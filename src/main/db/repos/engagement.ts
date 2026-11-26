// Analytics: the published posts and comments we track (engagement_targets)
// and every reading of their numbers (engagement_snapshots). A metric is NULL
// when the platform does not give it (N/A), never 0.
import { randomUUID } from 'node:crypto'
import type { EngagementExtra, EngagementKind, EngagementMetrics, EngagementSnapshot, EngagementState, Platform } from '@shared/types'
import { fromJson, stmt, type DB } from '../database'

const HOUR = 3_600_000
const DAY = 24 * HOUR

export interface TargetRow {
  id: string; kind: EngagementKind; ref_id: string; platform: Platform; user_id: string | null; project_id: string | null
  external_id: string; page_url: string; published_at: number; state: EngagementState; note: string | null
  next_check_at: number | null; checks: number; misses: number
  likes: number | null; replies: number | null; shares: number | null; views: number | null; extra: string; metrics_at: number | null
}

// When to look next: often while new, then less often; nothing after 90 days.
// (1 h, 6 h and 24 h after publishing; daily to 7 days; every 3 days to 30;
// weekly to 90.) `jitter` spreads checks out (0..1, ±10 % of the interval).
export function nextCheckAt(publishedAt: number, now: number, jitter = 0.5): number | null {
  const age = now - publishedAt
  const spread = (at: number, interval: number): number => Math.round(at + interval * 0.2 * (jitter - 0.5))
  if (age < HOUR) return publishedAt + HOUR
  if (age < 6 * HOUR) return publishedAt + 6 * HOUR
  if (age < DAY) return publishedAt + DAY
  if (age < 7 * DAY) return spread(now + DAY, DAY)
  if (age < 30 * DAY) return spread(now + 3 * DAY, 3 * DAY)
  if (age < 90 * DAY) return spread(now + 7 * DAY, 7 * DAY)
  return null
}

// The ID a collector looks for, from a published post's link.
export function postExternalId(platform: Platform, url: string, ref: string | null): string {
  if (platform === 'reddit') return ref && /^t3_/.test(ref) ? ref : ''
  if (platform === 'x') { const m = /\/status\/(\d+)/.exec(url); return m ? `x:${m[1]}` : '' }
  return (/urn:li:(?:activity|ugcPost|share):\d+/.exec(url) || [''])[0]
}

// Adds a target for every published post and posted comment that has none,
// and keeps them in step (a comment's ID found later, a post deleted in the
// app or removed by Reddit). A LinkedIn or X post marked posted without a link
// (Copy & open) is tracked once it is found among our posts on Check (T14).
export function syncTargets(db: DB, now = Date.now()): number {
  let added = 0
  const insert = stmt(db, `INSERT OR IGNORE INTO engagement_targets (id, kind, ref_id, platform, user_id, project_id, external_id, page_url, published_at, state, note, next_check_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  db.transaction(() => {
    const posts = db.prepare(`SELECT p.id, p.platform, p.status, p.url, p.external_ref, p.user_id, p.project_id, COALESCE(p.opened_at, p.created_at) AS at
      FROM created_posts p WHERE NOT EXISTS (SELECT 1 FROM engagement_targets t WHERE t.kind = 'post' AND t.ref_id = p.id)
      AND ((p.platform IN ('linkedin', 'x') AND p.status = 'published') OR (p.platform = 'reddit' AND p.status IN ('submitted', 'live', 'unconfirmed') AND p.external_ref LIKE 't3_%'))`).all() as { id: string; platform: Platform; status: string; url: string | null; external_ref: string | null; user_id: string | null; project_id: string | null; at: number }[]
    for (const p of posts) {
      if (p.platform !== 'reddit' && !p.url) {
        added += insert.run(randomUUID(), 'post', p.id, p.platform, p.user_id, p.project_id, '', '', p.at, 'active', LOOKING_FOR_POST, null, now, now).changes
        continue
      }
      const ext = postExternalId(p.platform, p.url || '', p.external_ref)
      const page = p.platform === 'reddit' ? (p.url || `https://www.reddit.com/comments/${ext.replace(/^t3_/, '')}/`) : (p.url || '')
      added += insert.run(randomUUID(), 'post', p.id, p.platform, p.user_id, p.project_id, ext, page, p.at, ext ? 'active' : 'untrackable', ext ? null : 'the post link has no ID', ext ? nextCheckAt(p.at, now) : null, now, now).changes
    }
    const comments = db.prepare(`SELECT c.id, c.platform, c.post_url, c.comment_url, c.external_id, c.id_source, c.id_note, c.user_id, c.project_id, COALESCE(c.posted_at, c.created_at) AS at
      FROM comments c WHERE c.status = 'posted' AND NOT EXISTS (SELECT 1 FROM engagement_targets t WHERE t.kind = 'comment' AND t.ref_id = c.id)`).all() as { id: string; platform: Platform; post_url: string; comment_url: string | null; external_id: string | null; id_source: string | null; id_note: string | null; user_id: string | null; project_id: string | null; at: number }[]
    for (const c of comments) {
      const ext = c.external_id || ''
      const state: EngagementState = c.id_source === 'untrackable' ? 'untrackable' : 'active'
      added += insert.run(randomUUID(), 'comment', c.id, c.platform, c.user_id, c.project_id, ext, commentPage(c.platform, c.post_url, c.comment_url), c.at, state, c.id_note, ext ? nextCheckAt(c.at, now) : null, now, now).changes
    }
    // A post deleted in the app, or removed by Reddit: stop.
    stmt(db, `UPDATE engagement_targets SET state = 'gone', note = 'deleted', next_check_at = NULL, updated_at = ?
      WHERE kind = 'post' AND state = 'active' AND ref_id IN (SELECT id FROM created_posts WHERE status IN ('deleted', 'removed'))`).run(now)
  })()
  return added
}
export const LOOKING_FOR_POST = 'no link yet: looked for among your latest posts on the next Check'

// Posts published by hand that were found (or not) among our latest posts.
export function setPostIdentity(db: DB, targetId: string, found: { url?: string; reason?: string }, now = Date.now()): void {
  const t = stmt(db, 'SELECT ref_id, platform FROM engagement_targets WHERE id = ?').get(targetId) as { ref_id: string; platform: Platform } | undefined
  if (!t) return
  db.transaction(() => {
    if (found.url) {
      stmt(db, 'UPDATE created_posts SET url = ?, updated_at = ? WHERE id = ?').run(found.url, now, t.ref_id)
      stmt(db, "UPDATE engagement_targets SET external_id = ?, page_url = ?, state = 'active', note = NULL, next_check_at = ?, updated_at = ? WHERE id = ?")
        .run(postExternalId(t.platform, found.url, null), found.url, now, now, targetId)
    } else {
      stmt(db, "UPDATE engagement_targets SET state = 'untrackable', note = ?, next_check_at = NULL, updated_at = ? WHERE id = ?").run(found.reason || 'not found for sure', now, targetId)
    }
  })()
}
// A link given afterwards ("Add link"): tracked from now on, whatever the lookup said.
export function addPostLink(db: DB, postId: string, url: string, now = Date.now()): void {
  db.transaction(() => {
    stmt(db, 'UPDATE created_posts SET url = ?, updated_at = ? WHERE id = ?').run(url, now, postId)
    const t = stmt(db, "SELECT id FROM engagement_targets WHERE kind = 'post' AND ref_id = ?").get(postId) as { id: string } | undefined
    if (t) setPostIdentity(db, t.id, { url }, now)
  })()
}
// IDs of our posts already tracked on a platform, so a lookup never takes one of those.
export function trackedPostIds(db: DB, platform: Platform): string[] {
  return (db.prepare("SELECT external_id AS id FROM engagement_targets WHERE kind = 'post' AND platform = ? AND external_id != ''").all(platform) as { id: string }[]).map((r) => r.id)
}

// The page a comment's numbers are read from: X replies have their own page;
// LinkedIn and Reddit comments are read on their post.
const commentPage = (platform: Platform, postUrl: string, commentUrl: string | null): string => (platform === 'x' ? commentUrl || '' : postUrl)

// Comments posted before their IDs were saved (or whose ID was not captured).
export function commentsNeedingId(db: DB, platform: Platform, limit: number): { targetId: string; commentId: string; postUrl: string; text: string }[] {
  return db.prepare(`SELECT t.id AS targetId, c.id AS commentId, c.post_url AS postUrl, c.text FROM engagement_targets t JOIN comments c ON c.id = t.ref_id
    WHERE t.kind = 'comment' AND t.platform = ? AND t.state = 'active' AND t.external_id = '' AND c.id_source IS NULL
    ORDER BY t.published_at DESC LIMIT ?`).all(platform, limit) as { targetId: string; commentId: string; postUrl: string; text: string }[]
}
// IDs already tracked for our other comments on the same post, so a lookup
// never takes one of those for this comment.
export function otherCommentIds(db: DB, commentId: string): string[] {
  return (db.prepare(`SELECT o.external_id AS id FROM comments c JOIN comments o ON o.platform = c.platform AND o.post_url = c.post_url AND o.id != c.id
    WHERE c.id = ? AND o.external_id IS NOT NULL`).all(commentId) as { id: string }[]).map((r) => r.id)
}
// The comment's text as it is on the site (it may have been edited there after
// it was copied); "edited" follows, when it started as an AI suggestion.
export function syncCommentText(db: DB, commentId: string, text: string): boolean {
  const next = String(text || '').replace(/\s+/g, ' ').trim()
  const c = stmt(db, 'SELECT text, suggestion_id FROM comments WHERE id = ?').get(commentId) as { text: string; suggestion_id: string | null } | undefined
  if (!next || !c || c.text.replace(/\s+/g, ' ').trim() === next) return false
  const s = c.suggestion_id ? stmt(db, 'SELECT comment FROM ai_suggestions WHERE id = ?').get(c.suggestion_id) as { comment: string | null } | undefined : undefined
  const edited = s ? (next !== String(s.comment || '').replace(/\s+/g, ' ').trim() ? 1 : 0) : null
  stmt(db, 'UPDATE comments SET text = ?, edited = COALESCE(?, edited) WHERE id = ?').run(next, edited, commentId)
  return true
}

// The answer of findComment: an ID only for a sure match (with the text as
// it is on the site, when the platform gives it).
export function setCommentIdentity(db: DB, targetId: string, found: { id?: string; url?: string; text?: string; reason?: string }, now = Date.now()): void {
  const t = stmt(db, 'SELECT ref_id, platform, published_at FROM engagement_targets WHERE id = ?').get(targetId) as { ref_id: string; platform: Platform; published_at: number } | undefined
  if (!t) return
  db.transaction(() => {
    if (found.id) {
      stmt(db, "UPDATE comments SET external_id = ?, comment_url = ?, id_source = 'matched', id_note = NULL WHERE id = ?").run(found.id, found.url || null, t.ref_id)
      if (found.text) syncCommentText(db, t.ref_id, found.text)
      const c = stmt(db, 'SELECT post_url, comment_url FROM comments WHERE id = ?').get(t.ref_id) as { post_url: string; comment_url: string | null }
      stmt(db, 'UPDATE engagement_targets SET external_id = ?, page_url = ?, next_check_at = ?, note = NULL, updated_at = ? WHERE id = ?')
        .run(found.id, commentPage(t.platform, c.post_url, c.comment_url), now, now, targetId)
    } else {
      const note = found.reason || 'not found for sure'
      stmt(db, "UPDATE comments SET id_source = 'untrackable', id_note = ? WHERE id = ?").run(note, t.ref_id)
      stmt(db, "UPDATE engagement_targets SET state = 'untrackable', note = ?, next_check_at = NULL, updated_at = ? WHERE id = ?").run(note, now, targetId)
    }
  })()
}

export function dueTargets(db: DB, platform: Platform, now: number, limit: number): TargetRow[] {
  return db.prepare(`SELECT * FROM engagement_targets WHERE platform = ? AND state = 'active' AND external_id != '' AND page_url != ''
    AND (next_check_at IS NULL OR next_check_at <= ?) ORDER BY COALESCE(next_check_at, 0), published_at DESC LIMIT ?`).all(platform, now, limit) as TargetRow[]
}
export const getTarget = (db: DB, id: string): TargetRow | undefined => stmt(db, 'SELECT * FROM engagement_targets WHERE id = ?').get(id) as TargetRow | undefined

// text: a comment's text as read on the site (X and Reddit).
export interface CheckResult { metrics?: EngagementMetrics & { extra?: EngagementExtra }; source?: string; gone?: boolean; missing?: string; error?: string; text?: string }
const MAX_MISSES = 3
// One check's outcome: numbers (a snapshot, unless nothing changed), not
// found (three times in a row: stop), gone, or an error (try again in an hour).
export function recordCheck(db: DB, targetId: string, r: CheckResult, now = Date.now()): void {
  const t = getTarget(db, targetId)
  if (!t) return
  db.transaction(() => {
    if (t.kind === 'comment' && r.text) syncCommentText(db, t.ref_id, r.text)
    if (r.metrics) {
      const m = r.metrics
      const extra = JSON.stringify(m.extra || {})
      const last = stmt(db, 'SELECT likes, replies, shares, views, extra FROM engagement_snapshots WHERE target_id = ? ORDER BY captured_at DESC LIMIT 1').get(targetId) as { likes: number | null; replies: number | null; shares: number | null; views: number | null; extra: string } | undefined
      const changed = !last || last.likes !== m.likes || last.replies !== m.replies || last.shares !== m.shares || last.views !== m.views || last.extra !== extra
      if (changed) stmt(db, 'INSERT INTO engagement_snapshots (target_id, captured_at, likes, replies, shares, views, extra, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(targetId, now, m.likes, m.replies, m.shares, m.views, extra, r.source || 'page_data')
      const next = nextCheckAt(t.published_at, now, Math.random())
      stmt(db, `UPDATE engagement_targets SET likes = ?, replies = ?, shares = ?, views = ?, extra = ?, metrics_at = ?, checks = checks + 1, misses = 0, note = NULL,
        next_check_at = ?, state = ?, updated_at = ? WHERE id = ?`).run(m.likes, m.replies, m.shares, m.views, extra, now, next, next === null ? 'done' : 'active', now, targetId)
    } else if (r.gone || (r.missing && t.misses + 1 >= MAX_MISSES)) {
      const hidden = /hides/.test(r.missing || '')
      stmt(db, 'UPDATE engagement_targets SET state = ?, note = ?, misses = misses + 1, checks = checks + 1, next_check_at = NULL, updated_at = ? WHERE id = ?')
        .run(hidden ? 'untrackable' : 'gone', r.missing || 'gone', now, targetId)
    } else if (r.missing) {
      stmt(db, 'UPDATE engagement_targets SET misses = misses + 1, checks = checks + 1, note = ?, next_check_at = ?, updated_at = ? WHERE id = ?').run(r.missing, now + 6 * HOUR, now, targetId)
    } else {
      stmt(db, 'UPDATE engagement_targets SET note = ?, next_check_at = ?, updated_at = ? WHERE id = ?').run(r.error || 'check failed', now + HOUR, now, targetId)
    }
  })()
}

// Page checks (LinkedIn, X) or API requests (Reddit) used since `since`, from
// the job history (analytics, and reading our history for the writing style). A failed job counts its whole allowance.
// The day's analytics use, counted per post or comment checked (Rahul, 20 Nov
// 2026), however many pages that took: a read counts each item; finding an item
// without an ID counts only when it is not found (one found is counted when read).
export function analyticsUsage(db: DB, platform: Platform, since: number): number {
  const rows = db.prepare(`SELECT kind, status, args, result FROM jobs WHERE platform = ? AND kind IN ('engagement', 'findComment', 'findPosts') AND created_at >= ? AND status IN ('running', 'succeeded', 'failed')`).all(platform, since) as { kind: string; status: string; args: string; result: string | null }[]
  return rows.reduce((n, r) => {
    const args = fromJson<{ items?: unknown[]; wants?: unknown[] }>(r.args, {})
    const result = r.status === 'succeeded' ? fromJson<{ found?: number; results?: { found?: number }[] }>(r.result, {}) : null
    if (r.kind === 'engagement') return n + (args.items?.length || 1)
    if (r.kind === 'findComment') return n + (result?.found === 1 ? 0 : 1)
    return n + (result?.results ? result.results.filter((x) => !x.found).length : args.wants?.length || 1)
  }, 0)
}

// ---- for the analytics screen ----
// by_hand: a comment marked posted by the person (no job), or a post published by hand (Copy & open).
export interface TargetView extends TargetRow { text: string; parent_url: string; item_url: string; project_name: string | null; user_name: string | null; by_hand: number }
export function targetViews(db: DB): TargetView[] {
  return db.prepare(`SELECT t.*,
      CASE WHEN t.kind = 'post' THEN TRIM(COALESCE(p.title, '') || CASE WHEN COALESCE(p.title, '') != '' AND COALESCE(p.body, '') != '' THEN ' — ' ELSE '' END || COALESCE(p.body, '')) ELSE c.text END AS text,
      CASE WHEN t.kind = 'post' THEN '' ELSE c.post_url END AS parent_url,
      CASE WHEN t.kind = 'post' THEN COALESCE(p.url, t.page_url) ELSE COALESCE(c.comment_url, c.post_url) END AS item_url,
      pr.name AS project_name, u.name AS user_name,
      CASE WHEN t.kind = 'comment' THEN (c.job_id IS NULL) ELSE (t.platform != 'reddit' AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'publish' AND j.status = 'succeeded' AND json_extract(j.result, '$.url') = p.url AND p.url IS NOT NULL)) END AS by_hand
    FROM engagement_targets t
    LEFT JOIN created_posts p ON t.kind = 'post' AND p.id = t.ref_id
    LEFT JOIN comments c ON t.kind = 'comment' AND c.id = t.ref_id
    LEFT JOIN projects pr ON pr.id = t.project_id
    LEFT JOIN users u ON u.id = t.user_id`).all() as TargetView[]
}
export function snapshotsOf(db: DB, targetIds: string[], before: number): Map<string, EngagementSnapshot[]> {
  const out = new Map<string, EngagementSnapshot[]>()
  if (!targetIds.length) return out
  for (let i = 0; i < targetIds.length; i += 500) {
    const ids = targetIds.slice(i, i + 500)
    const rows = db.prepare(`SELECT target_id, captured_at, likes, replies, shares, views, extra, source FROM engagement_snapshots
      WHERE captured_at < ? AND target_id IN (${ids.map(() => '?').join(', ')}) ORDER BY captured_at`).all(before, ...ids) as { target_id: string; captured_at: number; likes: number | null; replies: number | null; shares: number | null; views: number | null; extra: string; source: string }[]
    for (const r of rows) {
      const list = out.get(r.target_id) || []
      list.push({ at: r.captured_at, likes: r.likes, replies: r.replies, shares: r.shares, views: r.views, extra: fromJson(r.extra, {}), source: r.source })
      out.set(r.target_id, list)
    }
  }
  return out
}
// What fits in one job. LinkedIn: one page per post page (its comments come
// with it), nothing more for our own posts.
// What fits in one job: `budget` posts and comments (the daily limit counts
// items). limit: the pages the worker may load for them (a safety cap): Reddit
// two profile pages plus one per post; X one per item; LinkedIn one per post
// page, shared by our post and our comments on it.
export function pick(platform: Platform, due: TargetRow[], budget: number): { targets: TargetRow[]; limit: number } {
  const targets = due.slice(0, Math.max(0, Math.min(budget, platform === 'reddit' ? 100 : budget)))
  if (platform === 'reddit') return { targets, limit: 2 + targets.length }
  if (platform === 'x') return { targets, limit: targets.length }
  return { targets, limit: new Set(targets.map((t) => t.page_url)).size }
}

// One day's manual check: what was published in [from, to) that this person
// may see (userId null: everyone's). Older comments without an ID are looked
// up first; items read less than `freshMs` ago are left alone.
// after: when it was copied (posted by hand), before: when it was marked posted.
export interface DayPlan { find: { targetId: string; postUrl: string; text: string; after: number | null; before: number }[]; findPosts: { targetId: string; text: string; after: number | null; before: number }[]; read: TargetRow[]; fresh: number }
export function planDay(db: DB, q: { from: number; to: number; userId: string | null; now: number; freshMs: number }): Record<Platform, DayPlan> {
  const plan = { linkedin: { find: [], findPosts: [], read: [], fresh: 0 }, reddit: { find: [], findPosts: [], read: [], fresh: 0 }, x: { find: [], findPosts: [], read: [], fresh: 0 } } as Record<Platform, DayPlan>
  const rows = db.prepare(`SELECT t.*, c.text AS c_text, c.post_url AS c_post_url, c.id_source AS c_id_source, CASE WHEN c.job_id IS NULL AND c.created_at < c.posted_at THEN c.created_at END AS c_after,
      cp.body AS p_body, CASE WHEN cp.opened_at IS NOT NULL AND cp.created_at < cp.opened_at THEN cp.created_at END AS p_after FROM engagement_targets t
    LEFT JOIN comments c ON t.kind = 'comment' AND c.id = t.ref_id
    LEFT JOIN created_posts cp ON t.kind = 'post' AND cp.id = t.ref_id
    WHERE t.published_at >= ? AND t.published_at < ? AND (? IS NULL OR t.user_id = ?) ORDER BY t.published_at`).all(q.from, q.to, q.userId, q.userId) as (TargetRow & { c_text: string | null; c_post_url: string | null; c_id_source: string | null; c_after: number | null; p_body: string | null; p_after: number | null })[]
  for (const row of rows) {
    const p = plan[row.platform]
    if (row.state === 'gone' || row.state === 'untrackable') continue
    if (row.kind === 'post' && !row.external_id && row.platform !== 'reddit') {
      if (row.p_body) p.findPosts.push({ targetId: row.id, text: row.p_body, after: row.p_after, before: row.published_at })
      continue
    }
    if (row.kind === 'comment' && !row.external_id) {
      if (!row.c_id_source && row.c_post_url && row.c_text) p.find.push({ targetId: row.id, postUrl: row.c_post_url, text: row.c_text, after: row.c_after, before: row.published_at })
      continue
    }
    if (!row.external_id || !row.page_url) continue
    if (q.freshMs && row.metrics_at !== null && q.now - row.metrics_at < q.freshMs) { p.fresh += 1; continue }
    const { c_text: _t, c_post_url: _u, c_id_source: _s, c_after: _ca, p_body: _b, p_after: _pa, ...target } = row
    p.read.push(target as TargetRow)
  }
  return plan
}

// "Refresh now": due straight away.
export const markDueNow = (db: DB, id: string, now = Date.now()): void => { stmt(db, "UPDATE engagement_targets SET next_check_at = ?, updated_at = ? WHERE id = ? AND state = 'active'").run(now, now, id) }
