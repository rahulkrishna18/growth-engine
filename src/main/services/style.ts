// Writing style (T07): how the person writes English on each platform, so
// drafts sound like them. Only the style is learned, never the content:
// - measured here by counting (style-text.ts), and described by one AI call
//   that returns no quotes, topics or names;
// - learned only from what the person wrote on the platform (read on "Learn"
//   and on a refresh they accept, suggested after 30 days) or pasted; never
//   from replies and posts made in the app, which are often AI drafts;
// - every draft is checked for a run of words copied from earlier writing.
import { createHash } from 'node:crypto'
import { PLATFORM_LABEL, STYLE_MIN_SAMPLES, STYLE_READ_PER_KIND, STYLE_REFRESH_DAYS, type Platform, type PublicUser, type Result, type StyleProfileView } from '@shared/types'
import { startOfDay } from '@shared/report-labels'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import { analyticsUsage } from '../db/repos/engagement'
import { addSamples, deleteStyle, getStyle, learningSamples, sampleCounts, saveStyle, styleSamples, styleWordsOf, type StyleRow } from '../db/repos/style'
import { AiError, runAi } from './ai/client'
import { aiStatusBase } from './ai/config'
import { STYLE_SCHEMA, STYLE_SYSTEM, stylePrompt, type PromptStyle } from './ai/prompts'
import { tidy } from './ai/text'
import { analyticsSettings } from './engagement'
import { accounts } from './accounts'
import { jobQueue } from './job-queue'
import { log, logError } from './logger'
import { cleanStyleWords, copiedRun, isEnglish, statsLines, styleStats, withoutCopies, type StyleStats } from './style-text'
import { fromJson } from '../db/database'
import { getSetting, setSetting } from '../db/repos/settings'

const DAY = 86_400_000
const CAN_READ: Platform[] = ['linkedin', 'reddit', 'x']
const READ_COST: Record<Platform, number> = { reddit: 3, x: 3, linkedin: 4 }
const TEXT_CHARS = 1500
const perDay = (p: Platform): number => { const s = analyticsSettings(); return p === 'linkedin' ? s.linkedinPerDay : p === 'x' ? s.xPerDay : s.redditPerDay }
const isPlatform = (p: unknown): p is Platform => p === 'linkedin' || p === 'reddit' || p === 'x'
const SNOOZE_DAYS = 7                                   // "Not now" on the refresh reminder
const snoozeKey = (p: Platform): string => `styleRefreshSnooze:${p}`

export function styleView(platform: Platform, now = Date.now()): StyleProfileView {
  const row = getStyle(db(), platform)
  const stats = row ? fromJson<StyleStats | null>(row.stats, null) : null
  const available = sampleCounts(db(), platform)
  const note = !row ? ''
    : row.samples < STYLE_MIN_SAMPLES ? `Not enough English posts and comments yet (${row.samples} of ${STYLE_MIN_SAMPLES}). Drafts use the house style until there are more.`
      : !ownEnough(platform) ? `This style was learned from replies posted through the app, which are often AI drafts, so drafts don't use it. Learn from ${PLATFORM_LABEL[platform]} or paste your own posts to replace it.`
        : ''
  return {
    platform, exists: !!row, enabled: !!row?.enabled, keepHouseStyle: row ? !!row.keep_house_style : true,
    description: row?.description || '', styleWords: row ? styleWordsOf(row) : [], measured: stats ? statsLines(stats) : [],
    samples: row?.samples || 0, available, describedAt: row?.described_at ?? null, platformReadAt: row?.platform_read_at ?? null,
    refreshSuggested: !!row && !!row.enabled && CAN_READ.includes(platform) && !!row.platform_read_at && now - row.platform_read_at > STYLE_REFRESH_DAYS * DAY
      && now >= getSetting<number>(db(), snoozeKey(platform), 0),
    canReadPlatform: CAN_READ.includes(platform), note,
  }
}

// What drafts get: only when the style is on and was learned from enough text.
// A style counts only when the person's own writing (read or pasted) backs it:
// one learned earlier from the app's posts (often AI drafts) is not used.
function ownEnough(platform: Platform): boolean {
  const c = sampleCounts(db(), platform)
  return c.platform + c.pasted >= STYLE_MIN_SAMPLES
}

export function draftStyle(platform: Platform): PromptStyle | null {
  const row = getStyle(db(), platform)
  if (!row || !row.enabled || row.samples < STYLE_MIN_SAMPLES || !ownEnough(platform)) return null
  const stats = fromJson<StyleStats | null>(row.stats, null)
  return { description: row.description, measured: stats ? statsLines(stats) : [], styleWords: styleWordsOf(row), keepHouseStyle: !!row.keep_house_style }
}

// The copy check: a draft sharing COPY_RUN words in a row with the person's
// earlier writing on this platform gets a warning (only when the style is on).
export function copyWarning(platform: Platform, draft: string): string {
  const row = getStyle(db(), platform)
  if (!row || !row.enabled) return ''
  const run = copiedRun(draft, styleSamples(db(), platform, 500).map((s) => s.text))
  return run ? `This draft repeats words from your earlier writing ("${run}…"). Change that part, or get a new version.` : ''
}

// Learn (or refresh) the style. fromPlatform: read their latest history first
// (Reddit, X), only what is newer than the last read.
const learning = new Set<Platform>()
export async function learnStyle(user: PublicUser, platform: Platform, opts: { fromPlatform?: boolean } = {}): Promise<Result<StyleProfileView>> {
  if (!isPlatform(platform)) return { ok: false, error: 'Choose a platform.' }
  if (!aiStatusBase().configured) return { ok: false, error: 'AI is not set up yet. An administrator can add the API key in Settings → AI.', code: 'AI_NOT_CONFIGURED' }
  if (learning.has(platform)) return { ok: false, error: `Your ${PLATFORM_LABEL[platform]} style is already being learned.` }
  learning.add(platform)
  try {
    const now = Date.now()
    let row = getStyle(db(), platform)
    let readAt = row?.platform_read_at ?? null
    let lastRead: StyleProfileView['lastRead']
    if (opts.fromPlatform) {
      const a = accounts().list().find((s) => s.platform === platform)
      if (!a || a.state !== 'connected') return { ok: false, error: `Connect ${PLATFORM_LABEL[platform]} on the Accounts page first.` }
      if (perDay(platform) - analyticsUsage(db(), platform, startOfDay(now)) < READ_COST[platform]) return { ok: false, error: `Today's ${PLATFORM_LABEL[platform]} reading limit is used up (Settings → Analytics). Try again tomorrow.` }
      const r = await jobQueue().enqueue<{ items: { id: string; kind: 'post' | 'comment'; text: string; at: number | null }[]; used: number; seen?: Record<string, unknown> }>({
        kind: 'readHistory', platform, userId: user.id, label: `Read your ${PLATFORM_LABEL[platform]} posts for your writing style`, args: { perKind: STYLE_READ_PER_KIND },
      })
      if (!r.ok) return { ok: false, error: r.error }
      // Without an ID (some LinkedIn comments), the text's fingerprint keeps a re-read from adding it twice.
      const added = addSamples(db(), platform, 'platform', (r.value.items || []).map((i) => ({ kind: i.kind, text: i.text, externalId: i.id || `text:${createHash('sha256').update(i.text).digest('hex').slice(0, 24)}`, at: i.at })), now)
      readAt = now
      lastRead = { found: r.value.items?.length ?? 0, added }
      log(`[style] ${PLATFORM_LABEL[platform]}: read ${lastRead.found} of your posts and comments (${added} new); the platform sent ${JSON.stringify(r.value.seen || {})}`, lastRead.found ? 'log' : 'warn')
    }
    // The newest 10 posts and 10 comments in English (pasted ones count as comments).
    const english = learningSamples(db(), platform, 500).filter((s) => isEnglish(s.text))
    const texts = [...english.filter((s) => s.kind === 'post').slice(0, STYLE_READ_PER_KIND), ...english.filter((s) => s.kind === 'comment').slice(0, STYLE_READ_PER_KIND)].map((s) => s.text)
    const stats = styleStats(texts)
    row = saveStyle(db(), platform, { stats: JSON.stringify(stats), samples: stats.samples, platform_read_at: readAt, updated_by: user.id, ...(row ? {} : { enabled: 1, keep_house_style: 1 }) }, now)
    // Too little of their own writing: no description at all (an old one may have come from AI drafts).
    if (stats.samples < STYLE_MIN_SAMPLES) {
      saveStyle(db(), platform, { description: '', style_words: '[]', described_at: null }, now)
      return { ok: true, value: { ...styleView(platform, now), ...(lastRead ? { lastRead } : {}) } }
    }
    const sent = texts.map((t) => t.slice(0, TEXT_CHARS))
    const ai = await runAi<{ description: string; styleWords: string[]; formality: string }>({
      kind: 'style_profile', user, projectId: null, effort: 'low', schema: STYLE_SCHEMA, system: STYLE_SYSTEM, prompt: stylePrompt(platform, sent, statsLines(stats)),
    })
    // Nothing from their texts may slip into the description: any copied run is cut out.
    const description = withoutCopies(tidy(ai.data.description || ''), texts).slice(0, 1500)
    row = saveStyle(db(), platform, { description, style_words: JSON.stringify(cleanStyleWords(ai.data.styleWords)), described_at: Date.now(), updated_by: user.id })
    logActivity(db(), { userId: user.id, userName: user.name, platform, action: 'style_learned', detail: `${stats.samples} posts and comments${opts.fromPlatform ? ', read from the platform' : ''}` })
    return { ok: true, value: { ...styleView(platform), ...(lastRead ? { lastRead } : {}) } }
  } catch (e) {
    return e instanceof AiError ? { ok: false, error: e.message, code: e.code } : { ok: false, error: String((e as Error)?.message || e) }
  } finally { learning.delete(platform) }
}

// Pasted posts or comments: one per block, separated by a blank line or "---".
export function addPastedSamples(user: PublicUser, platform: Platform, text: string): Result<StyleProfileView> {
  if (!isPlatform(platform)) return { ok: false, error: 'Choose a platform.' }
  const blocks = String(text || '').replace(/^\s*-{3,}\s*$/gm, '').split(/\n\s*\n/).map((b) => b.trim()).filter((b) => b.length >= 20)
  if (!blocks.length) return { ok: false, error: 'Paste at least one post or comment of 20 characters or more. Separate them with a blank line.' }
  if (blocks.length > 50) return { ok: false, error: 'Paste at most 50 posts or comments at a time.' }
  addSamples(db(), platform, 'pasted', blocks.map((t) => ({ kind: 'comment' as const, text: t })))
  logActivity(db(), { userId: user.id, userName: user.name, platform, action: 'style_samples_added', detail: `${blocks.length} pasted` })
  return { ok: true, value: styleView(platform) }
}

export function updateStyle(user: PublicUser, platform: Platform, patch: { enabled?: boolean; keepHouseStyle?: boolean; description?: string }): Result<StyleProfileView> {
  if (!isPlatform(platform) || !getStyle(db(), platform)) return { ok: false, error: 'Learn your style for this platform first.' }
  const next: Partial<StyleRow> = { updated_by: user.id }
  if (patch.enabled !== undefined) next.enabled = patch.enabled ? 1 : 0
  if (patch.keepHouseStyle !== undefined) next.keep_house_style = patch.keepHouseStyle ? 1 : 0
  if (patch.description !== undefined) next.description = tidy(String(patch.description)).slice(0, 1500)
  saveStyle(db(), platform, next)
  return { ok: true, value: styleView(platform) }
}

// "Not now" on the refresh reminder: asked again in a week.
export function snoozeStyleRefresh(platform: Platform, now = Date.now()): Result<StyleProfileView> {
  if (!isPlatform(platform)) return { ok: false, error: 'Choose a platform.' }
  setSetting(db(), snoozeKey(platform), now + SNOOZE_DAYS * DAY)
  return { ok: true, value: styleView(platform, now) }
}

export function removeStyle(user: PublicUser, platform: Platform): Result<StyleProfileView> {
  if (!isPlatform(platform)) return { ok: false, error: 'Choose a platform.' }
  deleteStyle(db(), platform)
  logActivity(db(), { userId: user.id, userName: user.name, platform, action: 'style_deleted' })
  return { ok: true, value: styleView(platform) }
}
