// News for a project (T05): stories from Google News RSS (free, no key) for
// the project's news topics, ranked by AI for the project, and posts drafted
// from them in Compose. Only when someone asks: nothing runs in the
// background, and a refresh within 30 minutes reuses what was fetched.
// - topics: suggested once by AI from the project's facts, then edited by the person;
// - refresh: newest 20 per topic → one story per headline → last 7 days, English,
//   no leave-out words, not seen before → the 30 most covered and newest are ranked
//   (relevance, why it matters, a post angle) in one AI request.
// JSD_NEWS_BASE (development and tests only) points the feeds at a local server.
import { app, net } from 'electron'
import type { NewsRefreshResult, NewsState, PostDraft, PublicUser, Result } from '@shared/types'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import { getNews, getNewsTopics, insertNews, knownStoryKeys, lastNewsFetch, listNews, saveRanking, setNewsStatus, setNewsTopics, unrankedNews } from '../db/repos/news'
import { loadRelevance } from '../reused'
import { AiError, runAi } from './ai/client'
import { aiStatusBase } from './ai/config'
import { draftPost } from './ai/drafter'
import { NEWS_RANK_SCHEMA, NEWS_RANK_SYSTEM, NEWS_TOPICS_SCHEMA, NEWS_TOPICS_SYSTEM, newsRankPrompt, newsTopicsPrompt } from './ai/prompts'
import { tidy } from './ai/text'
import { log } from './logger'
import { NEWS_DAYS, NEWS_MIN_RELEVANCE, NEWS_PER_TOPIC, NEWS_RANKED, cleanTopics, englishHeadline, newsSearchUrl, parseNewsFeed, storyKey, type FeedItem } from './news-text'
import { projectFor } from './projects'

const DAY = 86_400_000
const REUSE_MS = 30 * 60_000
const FETCH_TIMEOUT = 10_000
const GAP_MS = 600        // between searches: one at a time, not a burst
const RETRY_MS = 2_000
const failed = (e: unknown): { ok: false; error: string; code?: string } => (e instanceof AiError ? { ok: false, error: e.message, code: e.code } : { ok: false, error: String((e as Error)?.message || e) })
const feedBase = (): string | undefined => (!app.isPackaged && process.env.JSD_NEWS_BASE ? process.env.JSD_NEWS_BASE : undefined)

function state(projectId: string, now = Date.now()): NewsState {
  return { topics: getNewsTopics(db(), projectId), items: listNews(db(), projectId, now - NEWS_DAYS * DAY), refreshedAt: lastNewsFetch(db(), projectId), minRelevance: NEWS_MIN_RELEVANCE }
}

export function newsState(user: PublicUser, projectId: string): Result<NewsState> {
  return projectFor(user, String(projectId)) ? { ok: true, value: state(String(projectId)) } : { ok: false, error: 'That project does not exist or is not yours.' }
}

// One AI request: five news topics from the project's facts. Suggest again
// asks for topics other than the current ones (else the same five come back).
export async function suggestNewsTopics(user: PublicUser, projectId: string): Promise<Result<NewsState>> {
  const project = projectFor(user, String(projectId))
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  if (!aiStatusBase().configured) return { ok: false, error: 'AI is not set up yet. Add news topics yourself, or ask an administrator to add the API key in Settings → AI.', code: 'AI_NOT_CONFIGURED' }
  try {
    const current = getNewsTopics(db(), project.id)
    const r = await runAi<{ topics: { topic: string }[] }>({ kind: 'news_topics', user, projectId: project.id, effort: 'low', system: NEWS_TOPICS_SYSTEM, prompt: newsTopicsPrompt(project, current), schema: NEWS_TOPICS_SCHEMA })
    const topics = cleanTopics(r.data.topics, current)
    if (!topics.length) return { ok: false, error: current.length ? 'No new news topics came back. Try again, or add some yourself.' : 'No news topics came back. Add some yourself.' }
    setNewsTopics(db(), project.id, topics)
    return { ok: true, value: state(project.id) }
  } catch (e) { return failed(e) }
}

export function saveNewsTopics(user: PublicUser, projectId: string, topics: unknown): Result<NewsState> {
  const project = projectFor(user, String(projectId))
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  setNewsTopics(db(), project.id, cleanTopics(topics))
  return { ok: true, value: state(project.id) }
}

async function fetchFeed(url: string): Promise<FeedItem[]> {
  const r = await net.fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT), headers: { accept: 'application/rss+xml, application/xml, text/xml' } })
  if (!r.ok) throw new Error(`Google News answered ${r.status}`)
  return parseNewsFeed(await r.text())
}
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
// Google News refuses quick bursts (429): one more try after a pause.
const fetchFeedAgain = (url: string): Promise<FeedItem[]> => fetchFeed(url).catch(async () => { await wait(RETRY_MS); return fetchFeed(url) })
// One topic: the exact phrase first; when that finds nothing this week, all of
// its words anywhere (a technical phrase rarely appears word for word in headlines).
async function searchTopic(topic: string, leaveOut: string[]): Promise<FeedItem[]> {
  const exact = await fetchFeedAgain(newsSearchUrl(topic, leaveOut, feedBase()))
  if (exact.length || !/\s/.test(topic.trim())) return exact
  await wait(GAP_MS)
  return fetchFeedAgain(newsSearchUrl(topic, leaveOut, feedBase(), false))
}

const refreshing = new Set<string>()
export async function refreshNews(user: PublicUser, projectId: string, now = Date.now()): Promise<Result<NewsRefreshResult>> {
  const project = projectFor(user, String(projectId))
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  const topics = getNewsTopics(db(), project.id)
  if (!topics.length) return { ok: false, error: 'Add at least one news topic first.' }
  if (refreshing.has(project.id)) return { ok: false, error: 'The news is already being refreshed.' }
  refreshing.add(project.id)
  try {
    const last = lastNewsFetch(db(), project.id)
    const reused = !!last && now - last < REUSE_MS
    let added = 0
    const failedTopics: string[] = []
    const emptyTopics: string[] = []
    if (!reused) {
      const leaveOut = project.excludeKeywords
      const results: { topic: string; items: FeedItem[] }[] = []
      for (const [n, t] of topics.entries()) {
        if (n) await wait(GAP_MS)
        const items = await searchTopic(t, leaveOut).catch((e: Error) => { failedTopics.push(t); log(`[news] "${t}": ${e.message}`, 'warn'); return null })
        if (items && !items.length) emptyTopics.push(t)
        results.push({ topic: t, items: items || [] })
      }
      if (failedTopics.length === topics.length) return { ok: false, error: 'Google News could not be reached. Check the internet connection and try again.' }
      // One story per headline: the most outlets covering it, the first topic that found it.
      const known = knownStoryKeys(db(), project.id)
      const { containsKeyword } = loadRelevance()
      const stories = new Map<string, FeedItem & { key: string; topic: string }>()
      for (const { topic, items } of results) {
        const newest = [...items].sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0)).slice(0, NEWS_PER_TOPIC)
        for (const i of newest) {
          const key = storyKey(i.title)
          if (!key || known.has(key)) continue
          if (i.publishedAt && now - i.publishedAt > NEWS_DAYS * DAY) continue
          if (!englishHeadline(i.title) || leaveOut.some((w) => containsKeyword(i.title, w))) continue
          const had = stories.get(key)
          if (!had) stories.set(key, { ...i, key, topic })
          else had.coverage = Math.max(had.coverage, i.coverage)
        }
      }
      added = insertNews(db(), project.id, [...stories.values()], now)
    }
    const ranked = await rank(user, project, now)
    logActivity(db(), { userId: user.id, userName: user.name, projectId: project.id, action: 'news_refreshed', detail: reused ? 'reused' : `${added} new stories` })
    log(`[news] ${project.name}: ${reused ? 'reused the last fetch' : `${added} new stories`}, ${ranked} ranked${failedTopics.length ? `; no answer for ${failedTopics.join(', ')}` : ''}`)
    return { ok: true, value: { ...state(project.id, now), added, ranked, reused, failedTopics, emptyTopics } }
  } catch (e) { return failed(e) } finally { refreshing.delete(project.id) }
}

// The 30 unranked stories most covered and newest, in one AI request (none when AI is not set up).
async function rank(user: PublicUser, project: NonNullable<ReturnType<typeof projectFor>>, now: number): Promise<number> {
  const items = unrankedNews(db(), project.id, NEWS_RANKED)
  if (!items.length || !aiStatusBase().configured) return 0
  // Short ids for the AI; mapped back here.
  const r = await runAi<{ items: { id: string; relevance: number; why: string; angle: string }[] }>({
    kind: 'news_rank', user, projectId: project.id, effort: 'low', system: NEWS_RANK_SYSTEM, schema: NEWS_RANK_SCHEMA,
    prompt: newsRankPrompt(project, items.map((i, n) => ({ id: String(n + 1), title: i.title, outlet: i.outlet, coverage: i.coverage }))),
  })
  const ranked = (Array.isArray(r.data.items) ? r.data.items : []).map((x) => {
    const item = items[Number(x.id) - 1]
    return item ? { id: item.id, relevance: Math.max(0, Math.min(100, Math.round(Number(x.relevance) || 0))), why: tidy(x.why || '').slice(0, 300), angle: tidy(x.angle || '').slice(0, 300) } : null
  }).filter((x): x is { id: string; relevance: number; why: string; angle: string } => !!x)
  saveRanking(db(), ranked, now)
  return ranked.length
}

export function dismissNews(user: PublicUser, id: string): Result<NewsState> {
  const item = getNews(db(), String(id))
  if (!item || !projectFor(user, item.projectId)) return { ok: false, error: 'That story does not exist or is not yours.' }
  setNewsStatus(db(), item.id, 'dismissed')
  return { ok: true, value: state(item.projectId) }
}

// A post about one story, drafted for Compose (the person publishes it there).
export async function draftFromNews(user: PublicUser, id: string, platform: PostDraft['platform']): Promise<Result<PostDraft & { newsId: string; projectId: string; newsTitle: string; newsOutlet: string }>> {
  const item = getNews(db(), String(id))
  if (!item || !projectFor(user, item.projectId)) return { ok: false, error: 'That story does not exist or is not yours.' }
  const r = await draftPost(user, {
    projectId: item.projectId, platform, promotion: 'auto', length: platform === 'x' ? 'short' : 'medium',
    brief: `A post reacting to this news: ${item.title} (${item.outlet}).${item.angle ? ` Angle: ${item.angle}` : ''}`,
  }, { title: item.title, outlet: item.outlet, publishedAt: item.publishedAt, link: item.link, why: item.why, angle: item.angle })
  if (!r.ok) return r
  setNewsStatus(db(), item.id, 'drafted')
  return { ok: true, value: { ...r.value, newsId: item.id, projectId: item.projectId, newsTitle: item.title, newsOutlet: item.outlet } }
}
