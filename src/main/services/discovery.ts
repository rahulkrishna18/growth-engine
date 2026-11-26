// Discovery for a project: each enabled platform with search phrases runs the
// existing worker `discover` (platforms in parallel) with the project's
// keywords; results are cleaned (shared/normalize.ts), matched keywords noted,
// and saved without duplicates. Reddit then gets its counts and exact times
// by ID in one batched request. When the project allows it, the AI's web
// search adds posts from the same platforms (T02); afterwards every new post
// is scored against the product in the background (match.ts).
import { createHash } from 'node:crypto'
import { contentKey, keywordMatches, leftOut, normalizeFoundPost, type Eligibility, type RawFoundPost } from '@shared/normalize'
import { MAX_POSTS_PER_PHRASE, PLATFORMS, PLATFORM_LABEL, type DiscoveredPost, type DiscoveryResult, type DiscoveryRun, type EmptyPhrase, type Platform, type Project, type PublicUser, type Result, type WebFindResult } from '@shared/types'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import { applyRedditCounts, getPost, redditPostsWithoutText, upsertPosts, type IncomingPost } from '../db/repos/posts'
import { loadRelevance } from '../reused'
import { AiError, runAi } from './ai/client'
import { aiStatusBase } from './ai/config'
import { autoSuggest } from './ai/drafter'
import { WEB_FIND_SCHEMA, WEB_FIND_SEARCHES, webFindPrompt, webFindSystem } from './ai/prompts'
import { postEvents } from './events'
import { jobQueue } from './job-queue'
import { logError } from './logger'
import { scoreInBackground } from './match'
import { WEB_DOMAINS, webFoundPosts } from './match-text'
import { discoveryConfig, projectFor } from './projects'

const WEB_DAYS = 30  // longer than the platforms' 7 days: search engines take time to list new posts

export { postEvents } from './events'

export function runnablePlatforms(project: Project): Platform[] {
  return PLATFORMS.filter((p) => project.platforms[p].enabled && project.platforms[p].searchQueries.length)
}

export async function discoverProject(user: PublicUser, projectId: string, only?: Platform[]): Promise<Result<DiscoveryRun>> {
  const project = projectFor(user, projectId)
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  const targets = runnablePlatforms(project).filter((p) => !only || only.includes(p))
  if (!targets.length) return { ok: false, error: 'Turn on at least one platform and add search phrases in the project settings.', code: 'NOT_CONFIGURED' }
  const webTargets = targets.filter((p) => WEB_DOMAINS[p].length)
  const web = project.webSearch && webTargets.length > 0 && aiStatusBase().configured
  const [platforms, webResult] = await Promise.all([Promise.all(targets.map((p) => discoverOne(user, project, p))), web ? findOnWeb(user, project, webTargets) : undefined])
  postEvents.emit('changed', project.id)
  scoreInBackground(user, project.id)
  return { ok: true, value: { platforms, ...(webResult ? { web: webResult } : {}) } }
}

// The AI's web search on the project's LinkedIn and X: up to 15 posts from
// the last 30 days, with searches the AI plans from the product. Kept like a
// platform's results (cleaned, no duplicates, leave-out words applied); the
// keyword boxes are not applied, as the match score judges these posts. A
// site Anthropic's search cannot reach is dropped and the search tried once more.
async function findOnWeb(user: PublicUser, project: Project, platforms: Platform[]): Promise<WebFindResult> {
  const fail = (error: string, code?: string): WebFindResult => {
    logActivity(db(), { userId: user.id, userName: user.name, projectId: project.id, action: 'web_find', status: 'failure', detail: error })
    return { ok: false, found: 0, added: 0, searches: 0, error, code }
  }
  const ask = (on: Platform[], domains: string[]) => runAi<{ items: unknown }>({
    kind: 'web_find', user, projectId: project.id, effort: 'low', system: webFindSystem(project), schema: WEB_FIND_SCHEMA,
    prompt: webFindPrompt({ platforms: on, phrases: on.flatMap((p) => project.platforms[p].searchQueries), today: new Date().toISOString().slice(0, 10), days: WEB_DAYS }),
    webSearch: { domains, maxUses: WEB_FIND_SEARCHES },
  })
  let r: Awaited<ReturnType<typeof ask>>
  try {
    try {
      r = await ask(platforms, platforms.flatMap((p) => WEB_DOMAINS[p]))
    } catch (e) {
      const blocked = e instanceof AiError ? e.blocked : []
      const domains = platforms.flatMap((p) => WEB_DOMAINS[p]).filter((d) => !blocked.includes(d))
      const left = platforms.filter((p) => WEB_DOMAINS[p].some((d) => domains.includes(d)))
      if (!blocked.length || !left.length) throw e
      logError(`[web] ${(e as Error).message} Searching ${left.join(', ')} only.`)
      platforms = left
      r = await ask(left, domains)
    }
  } catch (e) {
    return fail((e as Error).message, (e as { code?: string }).code)
  }
  const queries = r.searchLog || []
  const fetchedAt = Date.now()
  const found = webFoundPosts(r.data.items, r.seen || '', platforms, fetchedAt, WEB_DAYS)
  const { containsKeyword } = loadRelevance()
  let added = 0
  let kept = 0
  for (const platform of platforms) {
    const exclude = discoveryConfig(project, platform).keywords.excludeKeywords
    const raws = found.posts.filter((p) => p.platform === platform && !exclude.some((w) => containsKeyword(`${p.title} ${p.body}`, w)))
    if (!raws.length) continue
    const incoming = toIncoming(raws, platform, fetchedAt, []).map((p) => ({ ...p, source: 'web' as const }))
    const saved = upsertPosts(db(), { projectId: project.id, userId: user.id, platform, fetchedAt, posts: incoming })
    if (platform === 'reddit') await addRedditCounts(user, project, incoming.map((p) => p.externalId), saved.idByExternal)
    added += saved.added.length
    kept += incoming.length
  }
  const n = (count: number, one: string, many: string): string => `${count} ${count === 1 ? one : many}`
  const left = [found.notSeen && n(found.notSeen, 'link not from the search', 'links not from the search'), found.notPost && n(found.notPost, 'not a post', 'not posts'), found.old && `${found.old} too old`].filter(Boolean).join(', ')
  const searched = queries.length ? `; searched: ${queries.map((q) => `"${q.query}" (${n(q.results, 'result', 'results')})`).join(', ')}` : ''
  logActivity(db(), { userId: user.id, userName: user.name, projectId: project.id, action: 'web_find', detail: `${n(r.searches ?? 0, 'web search', 'web searches')}, ${n(kept, 'post', 'posts')} kept, ${added} new${left ? `; left out: ${left}` : ''}${searched}` })
  return { ok: true, found: kept, added, searches: r.searches ?? 0, queries }
}

async function discoverOne(user: PublicUser, project: Project, platform: Platform): Promise<DiscoveryResult> {
  const cfg = discoveryConfig(project, platform)
  const r = await jobQueue().enqueue<{ posts: RawFoundPost[]; ms: number; eligibility?: Eligibility; empty?: EmptyPhrase[] }>({
    kind: 'discover', platform, userId: user.id, projectId: project.id,
    label: `Discover · ${project.name} · ${PLATFORM_LABEL[platform]}`,
    args: { queries: cfg.queries, keywords: cfg.keywords, filters: cfg.filters, limit: cfg.filters.limit ?? MAX_POSTS_PER_PHRASE },
  })
  if (!r.ok) {
    logActivity(db(), { userId: user.id, userName: user.name, projectId: project.id, platform, action: 'discovery_run', status: 'failure', detail: r.error })
    return { platform, ok: false, found: 0, added: 0, updated: 0, duplicates: 0, error: r.error, code: r.code }
  }
  const fetchedAt = Date.now()
  const incoming = toIncoming(r.value.posts, platform, fetchedAt, cfg.keywords.requiredKeywordGroups)
  const saved = upsertPosts(db(), { projectId: project.id, userId: user.id, platform, fetchedAt, posts: incoming })
  if (platform === 'reddit') {
    // This search's posts, and earlier ones still without their own text.
    const ids = new Map([...redditPostsWithoutText(db(), project.id), ...saved.idByExternal])
    if (ids.size) await addRedditCounts(user, project, [...ids.keys()], ids)
  }
  // "Suggest replies automatically" (off by default): new posts only, in the background.
  if (project.autoGenerate && saved.added.length && aiStatusBase().configured) autoSuggest(user, project.id, saved.added)
  const result: DiscoveryResult = { platform, ok: true, found: incoming.length, added: saved.added.length, updated: saved.updated.length, duplicates: saved.duplicates }
  if (r.value.eligibility) { result.searched = r.value.eligibility.found; result.leftOut = leftOut(r.value.eligibility) }
  if (r.value.empty?.length) result.emptyPhrases = r.value.empty
  const searched = result.searched !== undefined ? `${result.searched} returned by the search, ` : ''
  const none = result.emptyPhrases ? `; no posts for ${result.emptyPhrases.map((e) => `"${e.phrase}" (${e.shown.replace('_', ' ')})`).join(', ')}` : ''
  logActivity(db(), { userId: user.id, userName: user.name, projectId: project.id, platform, action: 'discovery_run', detail: `${searched}${result.found} kept, ${result.added} new, ${result.updated} seen before, ${result.duplicates} duplicates${none}` })
  return result
}

// Found posts as stored: cleaned, with a content hash (duplicates) and the
// project's keywords they match.
function toIncoming(raws: RawFoundPost[], platform: Platform, fetchedAt: number, groups: string[][]): IncomingPost[] {
  const { containsKeyword } = loadRelevance()
  return raws.map((raw) => {
    const clean = normalizeFoundPost({ ...raw, platform }, fetchedAt)
    return {
      ...clean, rawBody: String(raw.body || ''), fullText: !!raw.fullText && !!clean.body,
      contentHash: createHash('sha256').update(contentKey(clean)).digest('hex'),
      keywordMatches: keywordMatches(`${clean.title} ${clean.body}`, groups, containsKeyword),
    }
  })
}

// One Quick search result kept in a project's inbox (for AI drafts and a
// tracked reply). Same cleaning and duplicate checks as discovery; a post the
// project already has is returned as it is (its status and drafts kept).
export function saveFoundPost(user: PublicUser, projectId: string, raw: RawFoundPost & { platform?: string }): Result<DiscoveredPost> {
  const project = projectFor(user, projectId)
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  const platform = raw?.platform as Platform
  if (!PLATFORMS.includes(platform) || !raw.url) return { ok: false, error: 'That post cannot be saved.' }
  const fetchedAt = Date.now()
  const incoming = toIncoming([{ ...raw, query: raw.query ? `Quick search: ${raw.query}` : 'Quick search' }], platform, fetchedAt, discoveryConfig(project, platform).keywords.requiredKeywordGroups)
  const saved = upsertPosts(db(), { projectId: project.id, userId: user.id, platform, fetchedAt, posts: incoming })
  const id = saved.idByExternal.get(incoming[0].externalId)
  const post = id ? getPost(db(), id) : undefined
  if (!post) return { ok: false, error: 'The post could not be saved.' }
  postEvents.emit('changed', project.id)
  scoreInBackground(user, project.id)   // its match score, like any found post
  return { ok: true, value: post }
}

// Best effort: without them the posts still show, with counts as unknown and
// the search card's text. Reddit has refused this request (HTTP 403) since
// mid-November 2026 (T18): after a refusal it is not sent again for a day.
let redditCountsRefusedAt = 0
async function addRedditCounts(user: PublicUser, project: Project, externalIds: string[], idByExternal: Map<string, string>): Promise<void> {
  const ids = externalIds.filter((id) => id.startsWith('t3_'))
  if (!ids.length || Date.now() - redditCountsRefusedAt < 24 * 60 * 60 * 1000) return
  const r = await jobQueue().enqueue<{ posts: Record<string, { score?: number; comments?: number; createdUtc?: number; text?: string; author?: string }> }>({
    kind: 'redditCounts', platform: 'reddit', userId: user.id, projectId: project.id, background: true, args: { ids },
  })
  if (!r.ok) {
    if (/HTTP 403/.test(r.error)) redditCountsRefusedAt = Date.now()
    logError(`[discovery] Reddit counts unavailable: ${r.error}`)
    return
  }
  db().transaction(() => {
    for (const [externalId, counts] of Object.entries(r.value.posts)) {
      const id = idByExternal.get(externalId)
      if (id) applyRedditCounts(db(), id, counts)
    }
  })()
}
