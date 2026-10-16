// Posting limits, per platform and per connected account (every person using
// the app on this computer shares the platform's account, so they share its
// limits): comments at most 5 a day, 5 minutes apart; posts at most 5 a day,
// 10 minutes apart. Fixed: nobody can change or bypass them. A request over a
// limit is refused at once (never queued: a wait of minutes would hold up the
// platform's other jobs).
//
// What counts, from what actually happened:
//   comments, LinkedIn and X posts: jobs queued, running or done, and failed
//     ones that may have reached the site (failed after the submit click);
//   Reddit posts: drafts opened in Chrome, unless cancelled.
// The day is local: it resets at midnight.
// No Electron here, so it is unit-tested directly.
import { PLATFORMS, PLATFORM_LABEL, WRITE_LIMITS, type Platform, type Result, type WriteKind, type WriteLimitState, type WriteLimitsStatus } from '@shared/types'
import { startOfDay } from '@shared/report-labels'
import type { DB } from '../db/database'

// Times of the writes that count, oldest first, since `since`.
function writeTimes(db: DB, platform: Platform, kind: WriteKind, since: number): number[] {
  if (kind === 'post' && platform === 'reddit') {
    return (db.prepare(`SELECT COALESCE(opened_at, created_at) AS at FROM created_posts
      WHERE platform = 'reddit' AND status != 'cancelled' AND COALESCE(opened_at, created_at) >= ? ORDER BY at`).all(since) as { at: number }[]).map((r) => r.at)
  }
  return (db.prepare(`SELECT created_at AS at FROM jobs WHERE platform = ? AND kind = ? AND created_at >= ?
    AND (status IN ('queued', 'running', 'succeeded') OR (status = 'failed' AND submission_phase IS NOT NULL)) ORDER BY created_at`)
    .all(platform, kind === 'comment' ? 'comment' : 'publish', since) as { at: number }[]).map((r) => r.at)
}

export function writeLimitState(db: DB, platform: Platform, kind: WriteKind, now = Date.now()): WriteLimitState {
  const { perDay, cooldownMs } = WRITE_LIMITS[kind]
  const dayStart = startOfDay(now)
  const today = writeTimes(db, platform, kind, dayStart)
  const recent = writeTimes(db, platform, kind, now - cooldownMs)
  const last = recent.length ? recent[recent.length - 1] : null
  const coolUntil = last !== null ? last + cooldownMs : null
  const full = today.length >= perDay
  const nextAt = full ? startOfDay(now, 1) : coolUntil !== null && coolUntil > now ? coolUntil : null
  return { used: today.length, limit: perDay, nextAt, reason: full ? 'daily' : nextAt ? 'cooldown' : null }
}

export function writeLimitsStatus(db: DB, now = Date.now()): WriteLimitsStatus {
  return {
    now,
    platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { comment: writeLimitState(db, p, 'comment', now), post: writeLimitState(db, p, 'post', now) }])) as WriteLimitsStatus['platforms'],
  }
}

const clock = (ms: number): string => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const minutes = (ms: number): string => { const m = Math.ceil(ms / 60_000); return m <= 1 ? 'about a minute' : `${m} minutes` }

// Refuses a comment or post over its platform's limit, with when it is allowed again.
export function checkWriteLimit(db: DB, platform: Platform, kind: WriteKind, now = Date.now()): Result {
  const s = writeLimitState(db, platform, kind, now)
  if (!s.reason || s.nextAt === null) return { ok: true, value: undefined }
  const what = kind === 'comment' ? 'comments' : 'posts'
  const name = PLATFORM_LABEL[platform]
  if (s.reason === 'daily') return { ok: false, error: `Today's ${s.limit} ${name} ${what} are used. The limit resets at midnight.`, code: 'WRITE_LIMIT' }
  const gap = WRITE_LIMITS[kind].cooldownMs / 60_000
  return { ok: false, error: `${name} ${what} need ${gap} minutes between them. Next one allowed at ${clock(s.nextAt)} (in ${minutes(s.nextAt - now)}).`, code: 'WRITE_LIMIT' }
}
