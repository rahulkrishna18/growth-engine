// What happened in a time range, for reports and the dashboard: comments,
// posts (LinkedIn/X published by the app, Reddit posted in Chrome), post
// edits and deletions, failed publishing; plus posts found and AI requests.
// Each by the time it happened. Filtering by person, project and platform is
// done by the caller (services/reports.ts).
import { PLATFORMS, type Platform, type ReportRow } from '@shared/types'
import { stmt, type DB } from '../database'

export interface Event { platform: Platform; projectId: string | null; userId: string | null; at: number }

const COMMENTS = `
SELECT c.id, c.platform, c.project_id, c.user_id, c.post_url, c.text, c.status, c.error_message, c.created_at, COALESCE(c.posted_at, c.created_at) AS at, c.edited,
       pr.name AS project_name, pr.deleted_at AS project_deleted, u.name AS user_name,
       p.id AS p_id, p.title AS p_title, p.body AS p_body, p.author AS p_author, p.community AS p_community, p.posted_at AS p_posted_at,
       p.posted_at_approx AS p_approx, p.first_seen_at AS p_found,
       s.comment AS ai_draft, s.why_comment, s.promotion_type,
       a.summary AS ai_summary, a.why_post
FROM comments c
LEFT JOIN projects pr ON pr.id = c.project_id
LEFT JOIN users u ON u.id = c.user_id
LEFT JOIN discovered_posts p ON p.id = c.post_id
LEFT JOIN ai_suggestions s ON s.id = c.suggestion_id
LEFT JOIN ai_suggestions a ON a.id = (
  SELECT x.id FROM ai_suggestions x WHERE x.post_id = c.post_id AND x.kind = 'analysis' AND x.created_at <= COALESCE(c.posted_at, c.created_at)
  ORDER BY x.created_at DESC LIMIT 1)
WHERE COALESCE(c.posted_at, c.created_at) >= ? AND COALESCE(c.posted_at, c.created_at) < ?`

// Reddit drafts that were never posted (still open, cancelled) are not actions.
const CREATED = `
SELECT cp.id, cp.platform, cp.status, cp.subreddit, cp.title, cp.body, cp.url, cp.removed_by, cp.note, cp.created_at AS at, cp.checked_at,
       cp.project_id, cp.user_id, pr.name AS project_name, pr.deleted_at AS project_deleted, u.name AS user_name,
       s.post_title AS ai_title, s.post_body AS ai_body, s.why_comment AS ai_why, s.promotion_type
FROM created_posts cp
LEFT JOIN projects pr ON pr.id = cp.project_id
LEFT JOIN users u ON u.id = cp.user_id
LEFT JOIN ai_suggestions s ON s.id = cp.ai_suggestion_id
WHERE cp.created_at >= ? AND cp.created_at < ?
  AND (cp.platform <> 'reddit' OR cp.status IN ('submitted', 'live', 'removed', 'unconfirmed'))`

// Edits and deletions (done or failed) and failed publishing. Their project
// comes from the job, else from the post they changed.
const JOBS = `
SELECT j.id, j.kind, j.platform, j.status, j.args, j.error_message, COALESCE(j.finished_at, j.created_at) AS at, j.user_id, u.name AS user_name,
       COALESCE(j.project_id, (SELECT cp.project_id FROM created_posts cp WHERE cp.platform = j.platform AND cp.url = json_extract(j.args, '$.url') LIMIT 1)) AS project_id,
       (SELECT cp.body FROM created_posts cp WHERE cp.platform = j.platform AND cp.url = json_extract(j.args, '$.url') LIMIT 1) AS post_body
FROM jobs j
LEFT JOIN users u ON u.id = j.user_id
WHERE json_valid(j.args)
  AND ((j.kind IN ('editPost', 'deletePost') AND j.status IN ('succeeded', 'failed')) OR (j.kind = 'publish' AND j.status = 'failed'))
  AND COALESCE(j.finished_at, j.created_at) >= ? AND COALESCE(j.finished_at, j.created_at) < ?`

const str = (v: unknown): string => (typeof v === 'string' ? v : '')
const platformOf = (v: unknown): Platform => (PLATFORMS.includes(v as Platform) ? (v as Platform) : 'linkedin')
const projectLabel = (name: unknown, deleted: unknown): string => (typeof name === 'string' ? `${name}${deleted ? ' (deleted)' : ''}` : 'No project')
const same = (a: string, b: string): boolean => a.replace(/\s+/g, ' ').trim() === b.replace(/\s+/g, ' ').trim()
function json(text: unknown): Record<string, unknown> {
  try { const v = JSON.parse(String(text)); return v && typeof v === 'object' ? v : {} } catch { return {} }
}
function base(r: Record<string, unknown>): Omit<ReportRow, 'id' | 'action' | 'status' | 'ok' | 'url' | 'text'> {
  return {
    at: Number(r.at), platform: platformOf(r.platform), projectId: (r.project_id as string) ?? null, projectName: projectLabel(r.project_name, r.project_deleted),
    userId: (r.user_id as string) ?? null, userName: str(r.user_name) || 'Unknown person', replyTo: null,
    aiSummary: '', whyPost: '', whyComment: '', aiDraft: '', promotionType: '', edited: null, title: '', community: '', checkedAt: null, error: '',
  }
}

export function reportRows(db: DB, from: number, to: number): ReportRow[] {
  const rows: ReportRow[] = []
  for (const r of stmt(db, COMMENTS).all(from, to) as Record<string, unknown>[]) {
    rows.push({
      ...base(r), id: `comment:${r.id}`, action: 'comment', status: str(r.status), ok: r.status === 'posted', url: str(r.post_url), text: str(r.text),
      replyTo: r.p_id ? { title: str(r.p_title), text: str(r.p_body), author: str(r.p_author), community: str(r.p_community), postedAt: (r.p_posted_at as number) ?? null, postedAtApprox: !!r.p_approx, foundAt: (r.p_found as number) ?? null } : null,
      aiSummary: str(r.ai_summary), whyPost: str(r.why_post), whyComment: str(r.why_comment), aiDraft: str(r.ai_draft), promotionType: str(r.promotion_type),
      edited: r.edited === null || r.edited === undefined ? null : !!r.edited, error: str(r.error_message),
    })
  }
  for (const r of stmt(db, CREATED).all(from, to) as Record<string, unknown>[]) {
    const reddit = r.platform === 'reddit'
    const aiText = reddit ? `${str(r.ai_title)}\n\n${str(r.ai_body)}`.trim() : str(r.ai_body)
    const finalText = reddit ? `${str(r.title)}\n\n${str(r.body)}`.trim() : str(r.body)
    const fromAi = r.ai_body !== null && r.ai_body !== undefined
    rows.push({
      ...base(r), id: `post:${r.id}`, action: 'post', status: str(r.status), ok: ['published', 'deleted', 'live', 'submitted'].includes(str(r.status)),
      url: str(r.url), text: str(r.body), title: str(r.title), community: str(r.subreddit), checkedAt: (r.checked_at as number) ?? null,
      whyComment: str(r.ai_why), aiDraft: fromAi ? aiText : '', promotionType: str(r.promotion_type), edited: fromAi ? !same(aiText, finalText) : null,
      error: r.status === 'removed' ? `Removed${r.removed_by ? ` by ${str(r.removed_by)}` : ''}` : r.status === 'unconfirmed' ? str(r.note) : '',
    })
  }
  for (const r of stmt(db, JOBS).all(from, to) as Record<string, unknown>[]) {
    const args = json(r.args)
    const ok = r.status === 'succeeded'
    const action = r.kind === 'editPost' ? 'post_edited' : r.kind === 'deletePost' ? 'post_deleted' : 'post'
    rows.push({
      ...base(r), id: `job:${r.id}`, action, ok, url: str(args.url),
      status: !ok ? 'failed' : action === 'post_edited' ? 'edited' : 'done',
      text: action === 'post_edited' ? str(args.newText) : action === 'post_deleted' ? str(r.post_body) : str(args.text),
      error: str(r.error_message),
    })
  }
  // Project names for jobs (the job query does not join them).
  const names = new Map<string, string>()
  for (const row of rows) {
    if (row.id.startsWith('job:') && row.projectId) {
      if (!names.has(row.projectId)) {
        const p = stmt(db, 'SELECT name, deleted_at FROM projects WHERE id = ?').get(row.projectId) as { name: string; deleted_at: number | null } | undefined
        names.set(row.projectId, p ? projectLabel(p.name, p.deleted_at) : 'No project')
      }
      row.projectName = names.get(row.projectId)!
    }
  }
  return rows.sort((a, b) => b.at - a.at || a.id.localeCompare(b.id))
}

export function foundEvents(db: DB, from: number, to: number): Event[] {
  return (stmt(db, 'SELECT platform, project_id, user_id, first_seen_at AS at FROM discovered_posts WHERE first_seen_at >= ? AND first_seen_at < ?').all(from, to) as Record<string, unknown>[])
    .map((r) => ({ platform: platformOf(r.platform), projectId: (r.project_id as string) ?? null, userId: (r.user_id as string) ?? null, at: Number(r.at) }))
}
export function aiEvents(db: DB, from: number, to: number): Event[] {
  return (stmt(db, `SELECT COALESCE(s.platform, p.platform) AS platform, s.project_id, s.user_id, s.created_at AS at
    FROM ai_suggestions s LEFT JOIN discovered_posts p ON p.id = s.post_id WHERE s.created_at >= ? AND s.created_at < ?`).all(from, to) as Record<string, unknown>[])
    .map((r) => ({ platform: platformOf(r.platform), projectId: (r.project_id as string) ?? null, userId: (r.user_id as string) ?? null, at: Number(r.at) }))
}

// New posts waiting in these projects' inboxes, and how many have an AI draft.
export function waitingPosts(db: DB, projectIds: string[]): { newPosts: number; withDraft: number } {
  if (!projectIds.length) return { newPosts: 0, withDraft: 0 }
  const r = db.prepare(`SELECT COUNT(*) AS n, SUM(EXISTS (SELECT 1 FROM ai_suggestions s WHERE s.post_id = p.id)) AS d
    FROM discovered_posts p WHERE p.status = 'new' AND p.project_id IN (${projectIds.map(() => '?').join(', ')})`).get(...projectIds) as { n: number; d: number | null }
  return { newPosts: r.n, withDraft: r.d ?? 0 }
}

export function projectRow(db: DB, id: string): { id: string; user_id: string; name: string; deleted_at: number | null } | undefined {
  return stmt(db, 'SELECT id, user_id, name, deleted_at FROM projects WHERE id = ?').get(id) as { id: string; user_id: string; name: string; deleted_at: number | null } | undefined
}
