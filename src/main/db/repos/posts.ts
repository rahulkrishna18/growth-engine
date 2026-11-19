// Discovered posts (the inbox) and the comments posted on them.
import { randomUUID } from 'node:crypto'
import type { CleanPost } from '@shared/normalize'
import { PLATFORMS, type DiscoveredPost, type EngagementCounts, type Platform, type PostPage, type PostAiFilter, type PostMatchFilter, type PostQuery, type PostSource, type PostStatus, MODERATE_MATCH, STRONG_MATCH } from '@shared/types'
import { fromJson, stmt, toJson, type DB } from '../database'
import { latestSuggestions } from './ai'

export interface PostRow {
  id: string; user_id: string | null; project_id: string; platform: string; external_id: string; url: string; title: string; body: string
  raw_body: string; author: string; author_headline: string; community: string; posted_at: number | null; posted_at_approx: number
  relative_time: string; first_seen_at: number; fetched_at: number; like_count: number | null; comment_count: number | null
  share_count: number | null; view_count: number | null; counts_at: number | null; discovery_query: string; keyword_matches: string
  content_hash: string; status: string; created_at: number; updated_at: number
  match_score: number | null; match_why: string; matched_at: number | null; source: string; full_text: number
}

// ---- saving discovery results ----
export interface IncomingPost extends CleanPost { rawBody: string; contentHash: string; keywordMatches: string[][]; source?: PostSource; fullText?: boolean }
export interface UpsertResult { added: string[]; updated: string[]; duplicates: number; idByExternal: Map<string, string> }

// Same post (same key) again: refresh it. Same text under another link (a
// reshare or a link variant): counted as a duplicate, not stored twice.
export function upsertPosts(db: DB, a: { projectId: string; userId: string | null; platform: Platform; fetchedAt: number; posts: IncomingPost[] }): UpsertResult {
  const out: UpsertResult = { added: [], updated: [], duplicates: 0, idByExternal: new Map() }
  db.transaction(() => {
    for (const p of a.posts) {
      const existing = stmt(db, 'SELECT id, posted_at, posted_at_approx FROM discovered_posts WHERE project_id = ? AND platform = ? AND external_id = ?')
        .get(a.projectId, a.platform, p.externalId) as { id: string; posted_at: number | null; posted_at_approx: number } | undefined
      if (existing) {
        // A better original time: an exact one replaces an estimate.
        const better = p.postedAt !== undefined && (existing.posted_at === null || (existing.posted_at_approx && !p.postedAtApprox))
        stmt(db, `UPDATE discovered_posts SET fetched_at = ?, updated_at = ?,
          body = CASE WHEN full_text = 0 AND length(?) > length(body) THEN ? ELSE body END, raw_body = CASE WHEN length(?) > length(raw_body) THEN ? ELSE raw_body END,
          author = CASE WHEN author = '' THEN ? ELSE author END, author_headline = CASE WHEN author_headline = '' THEN ? ELSE author_headline END,
          community = CASE WHEN community = '' THEN ? ELSE community END,
          posted_at = CASE WHEN ? THEN ? ELSE posted_at END, posted_at_approx = CASE WHEN ? THEN ? ELSE posted_at_approx END,
          relative_time = ?, like_count = COALESCE(?, like_count), comment_count = COALESCE(?, comment_count), share_count = COALESCE(?, share_count),
          view_count = COALESCE(?, view_count), counts_at = CASE WHEN ? THEN ? ELSE counts_at END, keyword_matches = ?, discovery_query = ?
          WHERE id = ?`).run(a.fetchedAt, a.fetchedAt, p.body, p.body, p.rawBody, p.rawBody, p.author, p.authorHeadline, p.community,
          better ? 1 : 0, p.postedAt ?? null, better ? 1 : 0, p.postedAtApprox ? 1 : 0, p.relativeTime,
          p.counts.likes, p.counts.comments, p.counts.shares, p.counts.views, hasCounts(p.counts) ? 1 : 0, a.fetchedAt,
          toJson(p.keywordMatches), p.query, existing.id)
        if (p.fullText) setFullText(db, existing.id, p.body, a.fetchedAt)
        out.updated.push(existing.id); out.idByExternal.set(p.externalId, existing.id)
        continue
      }
      const twin = stmt(db, 'SELECT id FROM discovered_posts WHERE project_id = ? AND platform = ? AND content_hash = ?').get(a.projectId, a.platform, p.contentHash) as { id: string } | undefined
      if (twin) {
        stmt(db, 'UPDATE discovered_posts SET fetched_at = ?, updated_at = ? WHERE id = ?').run(a.fetchedAt, a.fetchedAt, twin.id)
        out.duplicates += 1; out.idByExternal.set(p.externalId, twin.id)
        continue
      }
      const id = randomUUID()
      stmt(db, `INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, raw_body, author, author_headline, community,
        posted_at, posted_at_approx, relative_time, first_seen_at, fetched_at, like_count, comment_count, share_count, view_count, counts_at,
        discovery_query, keyword_matches, content_hash, status, source, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?, ?)`).run(
        id, a.userId, a.projectId, a.platform, p.externalId, p.url, p.title, p.body, p.rawBody, p.author, p.authorHeadline, p.community,
        p.postedAt ?? null, p.postedAtApprox ? 1 : 0, p.relativeTime, a.fetchedAt, a.fetchedAt,
        p.counts.likes, p.counts.comments, p.counts.shares, p.counts.views, hasCounts(p.counts) ? a.fetchedAt : null,
        p.query, toJson(p.keywordMatches), p.contentHash, p.source || 'search', a.fetchedAt, a.fetchedAt)
      if (p.fullText) setFullText(db, id, p.body, a.fetchedAt)
      out.added.push(id); out.idByExternal.set(p.externalId, id)
    }
  })()
  return out
}
// The post's own text (not a search card or snippet) replaces what is saved
// and clears the match score, so the post is scored on what it says.
function setFullText(db: DB, id: string, body: string, now: number): void {
  const text = body.replace(/\r\n?/g, '\n').trim()
  if (!text) return
  stmt(db, `UPDATE discovered_posts SET body = ?, full_text = 1, match_score = NULL, match_why = '', matched_at = NULL, updated_at = ?
    WHERE id = ? AND (full_text = 0 OR body <> ?)`).run(text, now, id, text)
}
const hasCounts = (c: EngagementCounts): boolean => c.likes !== null || c.comments !== null || c.shares !== null || c.views !== null

// Reddit counts, exact posting time, the post's own text and its author,
// looked up by ID after discovery (the search page shows only a card). New
// text replaces the card text and clears the match score, so the post is
// scored on what it says, not on its title.
export function applyRedditCounts(db: DB, id: string, c: { score?: number; comments?: number; createdUtc?: number; text?: string; author?: string }, now = Date.now()): void {
  stmt(db, `UPDATE discovered_posts SET like_count = COALESCE(?, like_count), comment_count = COALESCE(?, comment_count), counts_at = ?,
    posted_at = CASE WHEN ? IS NOT NULL THEN ? ELSE posted_at END, posted_at_approx = CASE WHEN ? IS NOT NULL THEN 0 ELSE posted_at_approx END,
    updated_at = ? WHERE id = ?`).run(num(c.score), num(c.comments), now, num(c.createdUtc), c.createdUtc ? Math.round(c.createdUtc * 1000) : null, num(c.createdUtc), now, id)
  if (typeof c.text === 'string') setFullText(db, id, c.text, now)
  const author = typeof c.author === 'string' && c.author && c.author !== '[deleted]' ? `u/${c.author}` : ''
  if (author) stmt(db, "UPDATE discovered_posts SET author = ? WHERE id = ? AND author = ''").run(author, id)
}
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null)

// ---- reading the inbox ----
function toPost(r: PostRow, myComments: DiscoveredPost['myComments'], ai?: DiscoveredPost['ai']): DiscoveredPost {
  const p: DiscoveredPost = {
    id: r.id, projectId: r.project_id, platform: r.platform as Platform, url: r.url, title: r.title, body: r.body, author: r.author,
    authorHeadline: r.author_headline, community: r.community, postedAtApprox: !!r.posted_at_approx, relativeTime: r.relative_time,
    firstSeenAt: r.first_seen_at, fetchedAt: r.fetched_at,
    counts: { likes: r.like_count, comments: r.comment_count, shares: r.share_count, views: r.view_count },
    discoveryQuery: r.discovery_query, keywordMatches: fromJson<string[][]>(r.keyword_matches, []), status: r.status as PostStatus,
    source: r.source === 'web' ? 'web' : 'search', myComments,
  }
  if (r.match_score !== null) p.match = { score: r.match_score, why: r.match_why, at: r.matched_at ?? 0 }
  if (r.posted_at !== null) p.postedAt = r.posted_at
  if (ai) p.ai = ai
  return p
}

// FTS5 query from free text: every word must appear, as a word prefix.
export function ftsQuery(search: string): string | null {
  const words = String(search || '').match(/[\p{L}\p{N}]+/gu)
  return words && words.length ? words.slice(0, 12).map((w) => `"${w}"*`).join(' ') : null
}

const SORTS = {
  fetched: 'p.fetched_at DESC, p.rowid DESC',
  posted: 'COALESCE(p.posted_at, p.fetched_at) DESC, p.rowid DESC',
  engagement: '(COALESCE(p.like_count, 0) + 2 * COALESCE(p.comment_count, 0) + 3 * COALESCE(p.share_count, 0)) DESC, p.fetched_at DESC',
  // The match score; posts scored before T02 only by a reply draft use its fit.
  fit: 'COALESCE(p.match_score, (SELECT s.relevance_score FROM ai_suggestions s WHERE s.post_id = p.id AND s.kind = \'analysis\' ORDER BY s.created_at DESC LIMIT 1)) DESC NULLS LAST, p.fetched_at DESC',
} as const
// The latest reply version (mention) of a post.
const LATEST_PROMOTION = "(SELECT s.promotion_type FROM ai_suggestions s WHERE s.post_id = p.id AND s.kind IN ('analysis', 'regenerate') ORDER BY s.created_at DESC LIMIT 1)"
const AI_FILTERS: Record<Exclude<PostAiFilter, 'any'>, string> = {
  drafted: 'EXISTS (SELECT 1 FROM ai_suggestions s WHERE s.post_id = p.id)',
  not_drafted: 'NOT EXISTS (SELECT 1 FROM ai_suggestions s WHERE s.post_id = p.id)',
  mentions: `${LATEST_PROMOTION} IN ('subtle_promotion', 'promotional')`,
}

const MATCH_FILTERS: Record<Exclude<PostMatchFilter, 'all'>, string> = {
  strong: `p.match_score >= ${STRONG_MATCH}`,
  moderate: `p.match_score >= ${MODERATE_MATCH} AND p.match_score < ${STRONG_MATCH}`,
  weak: `p.match_score < ${MODERATE_MATCH}`,
  unscored: 'p.match_score IS NULL',
}

export function queryPosts(db: DB, q: PostQuery): PostPage {
  const pageSize = Math.max(5, Math.min(100, Math.floor(q.pageSize || 20)))
  const page = Math.max(1, Math.floor(q.page || 1))
  // Each filter, so the platform and status tallies can leave out their own.
  const where = (skip: 'platform' | 'status' | 'match' | null): { sql: string; args: unknown[] } => {
    const parts = ['p.project_id = ?']
    const args: unknown[] = [q.projectId]
    if (skip !== 'platform' && q.platforms && q.platforms.length) { parts.push(`p.platform IN (${q.platforms.map(() => '?').join(', ')})`); args.push(...q.platforms) }
    if (skip !== 'status' && q.status && q.status !== 'all') { parts.push('p.status = ?'); args.push(q.status) }
    if (q.from) { parts.push('p.fetched_at >= ?'); args.push(q.from) }
    if (q.to) { parts.push('p.fetched_at < ?'); args.push(q.to) }
    if (q.ai && Object.hasOwn(AI_FILTERS, q.ai)) parts.push(AI_FILTERS[q.ai as keyof typeof AI_FILTERS])
    if (skip !== 'match' && q.match && Object.hasOwn(MATCH_FILTERS, q.match)) parts.push(MATCH_FILTERS[q.match as keyof typeof MATCH_FILTERS])
    const match = ftsQuery(q.search || '')
    if (match) { parts.push('p.rowid IN (SELECT rowid FROM discovered_posts_fts WHERE discovered_posts_fts MATCH ?)'); args.push(match) }
    return { sql: parts.join(' AND '), args }
  }
  const w = where(null)
  const total = (db.prepare(`SELECT COUNT(*) AS n FROM discovered_posts p WHERE ${w.sql}`).get(...w.args) as { n: number }).n
  const rows = db.prepare(`SELECT p.* FROM discovered_posts p WHERE ${w.sql} ORDER BY ${q.sort && Object.hasOwn(SORTS, q.sort) ? SORTS[q.sort] : SORTS.fetched} LIMIT ? OFFSET ?`)
    .all(...w.args, pageSize, (page - 1) * pageSize) as PostRow[]
  const wp = where('platform')
  const byPlatform = Object.fromEntries(PLATFORMS.map((p) => [p, 0])) as Record<Platform, number>
  for (const r of db.prepare(`SELECT p.platform, COUNT(*) AS n FROM discovered_posts p WHERE ${wp.sql} GROUP BY p.platform`).all(...wp.args) as { platform: Platform; n: number }[]) byPlatform[r.platform] = r.n
  const ws = where('status')
  const byStatus: Record<PostStatus, number> = { new: 0, commented: 0, dismissed: 0 }
  for (const r of db.prepare(`SELECT p.status, COUNT(*) AS n FROM discovered_posts p WHERE ${ws.sql} GROUP BY p.status`).all(...ws.args) as { status: PostStatus; n: number }[]) byStatus[r.status] = r.n
  const wm = where('match')
  const byMatch = db.prepare(`SELECT COALESCE(SUM(p.match_score >= ${STRONG_MATCH}), 0) AS strong,
    COALESCE(SUM(p.match_score >= ${MODERATE_MATCH} AND p.match_score < ${STRONG_MATCH}), 0) AS moderate, COALESCE(SUM(p.match_score < ${MODERATE_MATCH}), 0) AS weak,
    COALESCE(SUM(p.match_score IS NULL), 0) AS unscored FROM discovered_posts p WHERE ${wm.sql}`).get(...wm.args) as PostPage['byMatch']
  const ids = rows.map((r) => r.id)
  const comments = commentsForPosts(db, ids)
  const ai = latestSuggestions(db, ids)
  return { items: rows.map((r) => toPost(r, comments.get(r.id) || [], ai.get(r.id))), total, page, pageSize, byPlatform, byStatus, byMatch, scoring: false }
}

export function getPostRow(db: DB, id: string): PostRow | undefined {
  return stmt(db, 'SELECT * FROM discovered_posts WHERE id = ?').get(id) as PostRow | undefined
}
export function getPost(db: DB, id: string): DiscoveredPost | undefined {
  const r = getPostRow(db, id)
  return r ? toPost(r, commentsForPosts(db, [id]).get(id) || [], latestSuggestions(db, [id]).get(id)) : undefined
}
export function setPostStatus(db: DB, id: string, status: PostStatus, now = Date.now()): void {
  stmt(db, 'UPDATE discovered_posts SET status = ?, updated_at = ? WHERE id = ?').run(status, now, id)
}

// Reddit posts of a project still showing the search card instead of their own text.
export function redditPostsWithoutText(db: DB, projectId: string, limit = 500): Map<string, string> {
  const rows = db.prepare(`SELECT id, external_id FROM discovered_posts WHERE project_id = ? AND platform = 'reddit' AND full_text = 0
    AND external_id LIKE 't3_%' ORDER BY fetched_at DESC LIMIT ?`).all(projectId, limit) as { id: string; external_id: string }[]
  return new Map(rows.map((r) => [r.external_id, r.id]))
}

// ---- match scores (T02) ----
export interface MatchInput { id: string; platform: Platform; title: string; body: string; author: string; authorHeadline: string; community: string }
// Posts of a project the AI has not scored yet, newest found first.
export function unscoredPosts(db: DB, projectId: string, limit: number): MatchInput[] {
  return (db.prepare(`SELECT id, platform, title, body, author, author_headline, community FROM discovered_posts
    WHERE project_id = ? AND match_score IS NULL ORDER BY fetched_at DESC, rowid DESC LIMIT ?`).all(projectId, limit) as PostRow[])
    .map((r) => ({ id: r.id, platform: r.platform as Platform, title: r.title, body: r.body, author: r.author, authorHeadline: r.author_headline, community: r.community }))
}
export function countUnscored(db: DB, projectId: string): number {
  return (stmt(db, 'SELECT COUNT(*) AS n FROM discovered_posts WHERE project_id = ? AND match_score IS NULL').get(projectId) as { n: number }).n
}
export function saveMatches(db: DB, projectId: string, scores: { id: string; score: number; why: string }[], now = Date.now()): void {
  db.transaction(() => {
    for (const m of scores) stmt(db, 'UPDATE discovered_posts SET match_score = ?, match_why = ?, matched_at = ?, updated_at = ? WHERE id = ? AND project_id = ?').run(m.score, m.why, now, now, m.id, projectId)
  })()
}

// ---- comments ----
export function insertComment(db: DB, c: {
  userId: string | null; projectId: string | null; postId: string | null; platform: Platform; postUrl: string; text: string
  status: 'posted' | 'failed'; jobId: string | null; error?: { message: string; code?: string; submissionPhase?: string }; at: number
  suggestionId?: string | null; edited?: boolean | null   // from an AI suggestion, and whether the person changed it
  externalId?: string | null; commentUrl?: string | null  // the comment's own ID and link, when captured while posting
  idSource?: 'captured' | 'pasted'                        // pasted: the person gave its link (posted by hand)
  createdAt?: number                                      // posted by hand: when it was copied (at: when it was marked posted)
}): boolean {
  return stmt(db, `INSERT OR IGNORE INTO comments (id, user_id, project_id, post_id, platform, post_url, text, status, job_id, error_message, error_code, submission_phase, created_at, posted_at, suggestion_id, edited, external_id, comment_url, id_source)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), c.userId, c.projectId, c.postId, c.platform, c.postUrl, c.text, c.status, c.jobId,
    c.error?.message ?? null, c.error?.code ?? null, c.error?.submissionPhase ?? null, Math.min(c.createdAt ?? c.at, c.at), c.status === 'posted' ? c.at : null,
    c.suggestionId ?? null, c.edited === undefined || c.edited === null ? null : c.edited ? 1 : 0,
    c.externalId ?? null, c.commentUrl ?? null, c.externalId ? c.idSource || 'captured' : null).changes > 0
}
function commentsForPosts(db: DB, ids: string[]): Map<string, DiscoveredPost['myComments']> {
  const out = new Map<string, DiscoveredPost['myComments']>()
  if (!ids.length) return out
  const rows = db.prepare(`SELECT id, post_id, text, status, created_at, edited, job_id, external_id FROM comments WHERE post_id IN (${ids.map(() => '?').join(', ')}) ORDER BY created_at DESC`).all(...ids) as { id: string; post_id: string; text: string; status: 'posted' | 'failed'; created_at: number; edited: number | null; job_id: string | null; external_id: string | null }[]
  for (const r of rows) {
    const list = out.get(r.post_id) || []
    list.push({ id: r.id, text: r.text, status: r.status, at: r.created_at, ...(r.edited !== null ? { edited: !!r.edited } : {}), undoable: r.status === 'posted' && !r.job_id && !r.external_id })
    out.set(r.post_id, list)
  }
  return out
}
