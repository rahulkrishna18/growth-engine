// Replies and posts the person publishes by hand (Copy & open) and marks
// posted. "Not posted after all" (T15) takes such a mark back while it has not
// been found on the platform: the record and its analytics entry go, and an
// Inbox post with no other reply is new again (so the same text can be copied
// once more). Once found on the platform it was really posted, and stays.
import type { Platform, PublicUser, Result } from '@shared/types'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import { setPostStatus } from '../db/repos/posts'
import { stmt } from '../db/database'
import { analyticsEvents } from './engagement'
import { postEvents } from './events'
import { projectFor } from './projects'

export function unmarkReply(user: PublicUser, commentId: string): Result {
  const c = stmt(db(), 'SELECT id, user_id, project_id, post_id, platform, status, job_id, external_id FROM comments WHERE id = ?').get(String(commentId)) as
    { id: string; user_id: string | null; project_id: string | null; post_id: string | null; platform: Platform; status: string; job_id: string | null; external_id: string | null } | undefined
  if (!c || (user.role !== 'admin' && c.user_id !== user.id) || (c.project_id && !projectFor(user, c.project_id))) return { ok: false, error: 'That reply does not exist or is not yours.' }
  if (c.job_id || c.status !== 'posted') return { ok: false, error: 'Only a reply you marked as posted yourself can be taken back.' }
  if (c.external_id) return { ok: false, error: 'This reply was found on the site, so it was posted. Delete it there if you want it gone.' }
  db().transaction(() => {
    stmt(db(), "DELETE FROM engagement_targets WHERE kind = 'comment' AND ref_id = ?").run(c.id)
    stmt(db(), 'DELETE FROM comments WHERE id = ?').run(c.id)
    if (c.post_id) {
      const left = stmt(db(), "SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND status = 'posted'").get(c.post_id) as { n: number }
      if (!left.n) setPostStatus(db(), c.post_id, 'new')
    }
  })()
  logActivity(db(), { userId: user.id, userName: user.name, projectId: c.project_id || undefined, platform: c.platform, action: 'comment_unmarked', entityType: 'comment', entityId: c.id })
  postEvents.emit('changed', c.project_id)
  analyticsEvents.emit('changed')
  return { ok: true, value: undefined }
}

export function unmarkPost(user: PublicUser, postId: string): Result {
  const p = stmt(db(), "SELECT id, user_id, platform, url FROM created_posts WHERE id = ? AND platform IN ('linkedin', 'x') AND status = 'published'").get(String(postId)) as
    { id: string; user_id: string | null; platform: Platform; url: string | null } | undefined
  if (!p || (user.role !== 'admin' && p.user_id !== user.id)) return { ok: false, error: 'That post does not exist or is not yours.' }
  const t = stmt(db(), "SELECT external_id FROM engagement_targets WHERE kind = 'post' AND ref_id = ?").get(p.id) as { external_id: string } | undefined
  if (p.url || (t && t.external_id)) return { ok: false, error: 'This post has its link, so it was posted. Delete it on the site if you want it gone.' }
  db().transaction(() => {
    stmt(db(), "DELETE FROM engagement_targets WHERE kind = 'post' AND ref_id = ?").run(p.id)
    stmt(db(), 'DELETE FROM created_posts WHERE id = ?').run(p.id)
  })()
  logActivity(db(), { userId: user.id, userName: user.name, platform: p.platform, action: 'post_unmarked', entityType: 'post', entityId: p.id })
  analyticsEvents.emit('changed')
  return { ok: true, value: undefined }
}

// From Analytics: the item's reply or post.
export function unmarkTarget(user: PublicUser, targetId: string): Result {
  const t = stmt(db(), 'SELECT kind, ref_id FROM engagement_targets WHERE id = ?').get(String(targetId)) as { kind: 'post' | 'comment'; ref_id: string } | undefined
  if (!t) return { ok: false, error: 'That item does not exist.' }
  return t.kind === 'comment' ? unmarkReply(user, t.ref_id) : unmarkPost(user, t.ref_id)
}
