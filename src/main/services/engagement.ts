// Analytics collection, only when someone asks: Check on the Analytics screen
// reads the posts and comments published on the chosen day (checkDay), and
// Refresh now reads one item. There are no automatic background checks.
// The platform's worker reads the numbers (job kinds 'engagement'
// and 'findComment', background, read-only), within a daily limit per
// platform (page loads; Reddit: its profile pages, T18). User actions
// always go first: these are background jobs, one analytics job per platform
// at a time, and nothing runs while a platform is signed out or signing in.
// Comments posted before their IDs were saved are looked up once by their
// exact text and our account; only a single match is kept.
import { EventEmitter } from 'node:events'
import { PLATFORMS, PLATFORM_LABEL, type AnalyticsCheckState, type AnalyticsDayEstimate, type AnalyticsLimitsStatus, type AnalyticsSettings, type Platform, type PublicUser, type Result } from '@shared/types'
import { startOfDay } from '@shared/report-labels'
import { db } from '../db'
import {
  analyticsUsage, getTarget, markDueNow, otherCommentIds, pick, planDay, recordCheck, setCommentIdentity, setPostIdentity, syncTargets, trackedPostIds, type CheckResult, type DayPlan, type TargetRow,
} from '../db/repos/engagement'
import { getSetting, setSetting } from '../db/repos/settings'
import { logActivity } from '../db/repos/activity'
import { accounts } from './accounts'
import { jobQueue } from './job-queue'
import { log, logError } from './logger'

export const analyticsEvents = new EventEmitter()
const SETTINGS_KEY = 'analytics'
export const DEFAULT_ANALYTICS: AnalyticsSettings = { linkedinPerDay: 50, xPerDay: 50, redditPerDay: 50 } // 50 each (Rahul 24 Nov; was LinkedIn 30, X 60)
const DAY_MS = 86_400_000
// Per job, so a background job never holds a platform for long.
const PER_JOB: Record<Platform, number> = { linkedin: 4, x: 5, reddit: 20 }

export function analyticsSettings(): AnalyticsSettings {
  // Only the limits (an older "automatic checks" flag, if saved, is ignored).
  const saved = getSetting<Partial<AnalyticsSettings>>(db(), SETTINGS_KEY, {})
  return { linkedinPerDay: saved.linkedinPerDay ?? DEFAULT_ANALYTICS.linkedinPerDay, xPerDay: saved.xPerDay ?? DEFAULT_ANALYTICS.xPerDay, redditPerDay: saved.redditPerDay ?? DEFAULT_ANALYTICS.redditPerDay }
}
const perDay = (s: AnalyticsSettings, p: Platform): number => (p === 'linkedin' ? s.linkedinPerDay : p === 'x' ? s.xPerDay : s.redditPerDay)

export function limitsStatus(now = Date.now()): AnalyticsLimitsStatus {
  const since = startOfDay(now)
  return { settings: analyticsSettings(), usedToday: Object.fromEntries(PLATFORMS.map((p) => [p, analyticsUsage(db(), p, since)])) as Record<Platform, number> }
}

export function saveAnalyticsSettings(user: PublicUser, input: Partial<AnalyticsSettings>): Result<AnalyticsSettings> {
  const cur = analyticsSettings()
  const num = (v: unknown, fallback: number): number | null => {
    if (v === undefined) return fallback
    const n = Math.round(Number(v))
    return Number.isFinite(n) && n >= 0 && n <= 1000 ? n : null
  }
  const next: AnalyticsSettings = {
    linkedinPerDay: num(input.linkedinPerDay, cur.linkedinPerDay) ?? -1,
    xPerDay: num(input.xPerDay, cur.xPerDay) ?? -1,
    redditPerDay: num(input.redditPerDay, cur.redditPerDay) ?? -1,
  }
  if (next.linkedinPerDay < 0 || next.xPerDay < 0 || next.redditPerDay < 0) return { ok: false, error: 'Use whole numbers from 0 to 1000 for the daily limits.' }
  setSetting(db(), SETTINGS_KEY, next)
  logActivity(db(), { userId: user.id, userName: user.name, action: 'analytics_settings_changed', detail: `per day: LinkedIn ${next.linkedinPerDay}, X ${next.xPerDay}, Reddit ${next.redditPerDay}` })
  analyticsEvents.emit('changed')
  return { ok: true, value: next }
}

// ---- collection ----
const running = new Set<Platform>()
function ready(platform: Platform): boolean {
  const a = accounts().list().find((s) => s.platform === platform)
  return !!a && a.state === 'connected' && !a.signingIn
}

// A comment without an ID (posted by hand, or before IDs were saved): its ID
// for a sure match (also when its text was edited on the site), otherwise untrackable.
// Pages the worker may load to find one comment (a safety cap); it counts as one item.
const FIND_COST = 3
async function findOne(platform: Platform, need: DayPlan['find'][number], userId?: string): Promise<number> {
  const t = getTarget(db(), need.targetId)
  const exclude = t ? otherCommentIds(db(), t.ref_id) : []
  const r = await jobQueue().enqueue<{ found: number; id?: string; url?: string; text?: string; how?: string; reason?: string; used?: number }>({
    kind: 'findComment', platform, background: true, label: `Find our comment · ${PLATFORM_LABEL[platform]}`,
    args: { postUrl: need.postUrl, text: need.text, after: need.after, before: need.before, exclude, limit: FIND_COST }, ...(userId ? { userId } : {}),
  })
  if (!r.ok) return 1
  setCommentIdentity(db(), need.targetId, r.value.found === 1 ? { id: r.value.id, url: r.value.url, text: r.value.text } : { reason: r.value.reason })
  log(`[analytics] ${PLATFORM_LABEL[platform]} comment without an ID: ${r.value.found === 1 ? `found ${r.value.id} (${r.value.how || 'exact'})` : `untrackable (${r.value.reason})`}`)
  analyticsEvents.emit('changed')
  return r.value.found === 1 ? 0 : 1   // one found is counted when its numbers are read
}

// Posts published by hand without a link (T14): one job per platform reads
// our latest posts once and matches each by text. Returns what it used.
// Pages the worker may load to find them (a safety cap); each counts as one item.
const FIND_POSTS_COST: Record<Platform, number> = { linkedin: 3, x: 2, reddit: 0 }
async function findPostsOf(platform: Platform, wants: DayPlan['findPosts'], userId?: string): Promise<number> {
  const r = await jobQueue().enqueue<{ results: { key: string; found: number; url?: string; how?: string; reason?: string }[]; used?: number; seen?: unknown }>({
    kind: 'findPosts', platform, background: true, label: `Find your posts · ${PLATFORM_LABEL[platform]} · ${wants.length}`,
    args: { wants: wants.map((w) => ({ key: w.targetId, text: w.text, after: w.after, before: w.before })), exclude: trackedPostIds(db(), platform), limit: FIND_POSTS_COST[platform] }, ...(userId ? { userId } : {}),
  })
  if (!r.ok) { log(`[analytics] ${PLATFORM_LABEL[platform]} posts without a link: ${r.error}`, 'warn'); return wants.length }
  for (const res of r.value.results || []) setPostIdentity(db(), res.key, res.found ? { url: res.url } : { reason: res.reason })
  const found = (r.value.results || []).filter((x) => x.found).length
  log(`[analytics] ${PLATFORM_LABEL[platform]} posts without a link: ${found} of ${wants.length} found; the page held ${JSON.stringify(r.value.seen || {})}`)
  analyticsEvents.emit('changed')
  return wants.length - found   // the ones found are counted when their numbers are read
}

// One job: reads the numbers of a batch and records them. Returns what it used.
async function collect(platform: Platform, batch: { targets: TargetRow[]; limit: number }, userId?: string): Promise<Result<{ used: number }>> {
  if (!batch.targets.length || batch.limit <= 0) return { ok: false, error: 'Nothing to check.' }
  const items = batch.targets.map((t) => ({ key: t.id, kind: t.kind, externalId: t.external_id, pageUrl: t.page_url }))
  const r = await jobQueue().enqueue<{ results: (CheckResult & { key: string })[]; used: number }>({
    kind: 'engagement', platform, background: true, label: `Engagement check · ${PLATFORM_LABEL[platform]} · ${items.length} ${items.length === 1 ? 'item' : 'items'}`,
    args: { items, limit: batch.limit }, ...(userId ? { userId } : {}),
  })
  if (!r.ok) { log(`[analytics] ${PLATFORM_LABEL[platform]} check failed: ${r.error}`, 'warn'); return { ok: false, error: r.error } }
  const at = Date.now()
  for (const res of r.value.results || []) recordCheck(db(), res.key, res, at)
  log(`[analytics] ${PLATFORM_LABEL[platform]}: ${r.value.results.filter((x) => x.metrics).length} of ${items.length} read (${r.value.used} ${platform === 'reddit' ? 'requests' : 'pages'})`)
  analyticsEvents.emit('changed')
  return { ok: true, value: { used: items.length } }   // one per post or comment
}

// "Refresh now" for one item (counts against the day's limit).
export async function refreshTarget(user: PublicUser, id: string): Promise<Result> {
  const t = getTarget(db(), String(id))
  if (!t || (user.role !== 'admin' && t.user_id !== user.id)) return { ok: false, error: 'That item does not exist or is not yours.' }
  if (!['active', 'done'].includes(t.state) || !t.external_id) return { ok: false, error: 'This item is not being tracked.' }
  if (!ready(t.platform)) return { ok: false, error: `Connect ${PLATFORM_LABEL[t.platform]} on the Accounts page first.` }
  if (running.has(t.platform)) return { ok: false, error: `A ${PLATFORM_LABEL[t.platform]} check is already running. Try again in a minute.` }
  const settings = analyticsSettings()
  const batch = pick(t.platform, [t], Number.MAX_SAFE_INTEGER)
  const left = perDay(settings, t.platform) - analyticsUsage(db(), t.platform, startOfDay(Date.now()))
  if (left < 1) return { ok: false, error: `Today's ${PLATFORM_LABEL[t.platform]} limit for analytics is used up. It opens again tomorrow.` }
  markDueNow(db(), t.id)
  running.add(t.platform)
  try { const r = await collect(t.platform, batch, user.id); return r.ok ? { ok: true, value: undefined } : r } finally { running.delete(t.platform) }
}

// What Check would use for one day, per platform, against today's limit.
export function estimateDay(user: PublicUser, input: { from: number; to: number }, now = Date.now()): Result<AnalyticsDayEstimate> {
  const from = Number(input.from); const to = Number(input.to)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_RANGE_MS) return { ok: false, error: 'Choose a day, or the last 7 or 30 days.' }
  try { syncTargets(db(), now) } catch { /* the estimate uses what is there */ }
  const plan = planDay(db(), { from, to, userId: user.role === 'admin' ? null : user.id, now, freshMs: 0 })
  const settings = analyticsSettings()
  const since = startOfDay(now)
  return {
    ok: true,
    value: {
      platforms: Object.fromEntries(PLATFORMS.map((p) => {
        // One per post or comment, however many pages it takes.
        const items = plan[p].read.length + plan[p].find.length + plan[p].findPosts.length
        return [p, { items, cost: items, used: analyticsUsage(db(), p, since), limit: perDay(settings, p) }]
      })) as AnalyticsDayEstimate['platforms'],
    },
  }
}

// ---- checking one day (the Analytics screen's date) ----
// Every post and comment published that day that this person may see: older
// comments without an ID are looked up first, then the numbers are read, in
// small background jobs per platform, within today's limits. Items read in the
// last FRESH_MS are skipped unless `force`. Opening another date supersedes
// a running check: its current job finishes, then the new day's check runs.
export const FRESH_MS = 30 * 60_000
// One day, or the last 7 or 30 days (with a day of slack for clock changes).
const MAX_RANGE_MS = 31 * DAY_MS
let generation = 0
let current: AnalyticsCheckState | null = null
export const checkState = (): AnalyticsCheckState | null => current
const changedCheck = (): void => { analyticsEvents.emit('check', current) }

export function checkDay(user: PublicUser, input: { from: number; to: number; day: string; force?: boolean; platforms?: Platform[] }, now = Date.now()): Result<AnalyticsCheckState> {
  const from = Number(input.from); const to = Number(input.to)
  if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > MAX_RANGE_MS) return { ok: false, error: 'Choose a day, or the last 7 or 30 days.' }
  // One platform's Check, or all of them (Check all).
  const only = Array.isArray(input.platforms) ? PLATFORMS.filter((p) => input.platforms!.includes(p)) : null
  if (only && !only.length) return { ok: false, error: 'Choose a platform to check.' }
  try { syncTargets(db(), now) } catch (e) { logError(`[analytics] could not update the tracked list: ${(e as Error).message}`) }
  const plan = planDay(db(), { from, to, userId: user.role === 'admin' ? null : user.id, now, freshMs: input.force ? 0 : FRESH_MS })
  if (only) for (const p of PLATFORMS) if (!only.includes(p)) plan[p] = { find: [], findPosts: [], read: [], fresh: 0 }
  const gen = ++generation
  const state: AnalyticsCheckState = {
    day: String(input.day || ''), from, to, platform: only && only.length === 1 ? only[0] : null, running: true, startedAt: now, finishedAt: null,
    platforms: Object.fromEntries(PLATFORMS.map((p) => { const n = plan[p].find.length + plan[p].findPosts.length + plan[p].read.length; return [p, { status: n ? 'waiting' : 'nothing', total: n, done: 0, fresh: plan[p].fresh, left: 0 }] })) as AnalyticsCheckState['platforms'],
  }
  current = state
  changedCheck()
  void Promise.all(PLATFORMS.map((p) => checkPlatform(p, plan[p], state, gen, user.id).catch((e: Error) => logError(`[analytics] ${PLATFORM_LABEL[p]} day check: ${e.message}`))))
    .then(() => { if (current === state) { state.running = false; state.finishedAt = Date.now(); changedCheck() } })
  return { ok: true, value: state }
}

async function checkPlatform(platform: Platform, plan: DayPlan, state: AnalyticsCheckState, gen: number, userId: string): Promise<void> {
  const p = state.platforms[platform]
  if (!p.total) return
  if (!ready(platform)) { p.status = 'not_connected'; changedCheck(); return }
  // Wait for an analytics job of this platform already running (up to 3 minutes).
  for (let i = 0; i < 360 && running.has(platform); i += 1) await new Promise((r) => setTimeout(r, 500))
  if (gen !== generation) return
  if (running.has(platform)) { p.status = 'busy'; changedCheck(); return }
  running.add(platform)
  p.status = 'running'; changedCheck()
  try {
    const settings = analyticsSettings()
    let left = perDay(settings, platform) - analyticsUsage(db(), platform, startOfDay(Date.now()))
    // Posts published by hand first, then older comments; each one found becomes one more to read.
    let remaining = [...plan.read]
    let notFound = 0
    if (plan.findPosts.length) {
      if (left < plan.findPosts.length) notFound += plan.findPosts.length
      else {
        left -= await findPostsOf(platform, plan.findPosts, userId)
        p.done += plan.findPosts.length
        for (const w of plan.findPosts) {
          const t = getTarget(db(), w.targetId)
          if (t && t.external_id && t.state === 'active') { remaining.push(t); p.total += 1 }
        }
        changedCheck()
      }
      if (gen !== generation) return
    }
    for (const need of plan.find) {
      if (gen !== generation) return
      if (left < 1) { notFound += 1; continue }
      left -= await findOne(platform, need, userId)
      p.done += 1
      const t = getTarget(db(), need.targetId)
      if (t && t.external_id && t.state === 'active') { remaining.push(t); p.total += 1 }
      changedCheck()
    }
    while (remaining.length && gen === generation) {
      const batch = pick(platform, remaining, Math.min(left, PER_JOB[platform]))
      if (!batch.targets.length) break
      const r = await collect(platform, batch, userId)
      left -= batch.targets.length
      const taken = new Set(batch.targets.map((t) => t.id))
      remaining = remaining.filter((t) => !taken.has(t.id))
      p.done += batch.targets.length
      changedCheck()
    }
    if (gen !== generation) return
    // Not checked: today's limit was reached first.
    p.left = notFound + remaining.length
    p.status = p.left > 0 ? 'limit' : 'done'
    changedCheck()
  } finally { running.delete(platform) }
}
