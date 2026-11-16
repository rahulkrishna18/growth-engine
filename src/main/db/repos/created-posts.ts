// LinkedIn and X posts: published by the person with Copy & open and marked
// posted (earlier, published by the app). Reddit drafts: reddit-posts.ts.
// Stored in created_posts; the post's link, when known, keys it for analytics.
import { randomUUID } from 'node:crypto'
import type { Platform } from '@shared/types'
import { stmt, type DB } from '../database'

export function insertPublishedPost(db: DB, p: { userId: string | null; projectId: string | null; platform: Platform; body: string; url: string | null; ref?: string; aiSuggestionId?: string | null; copiedAt?: number }, now = Date.now()): string {
  // Published by hand: created when copied, opened (published) when marked posted.
  const id = randomUUID()
  stmt(db, `INSERT INTO created_posts (id, platform, status, body, url, external_ref, user_id, project_id, ai_suggestion_id, created_at, opened_at, updated_at)
    VALUES (?, ?, 'published', ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, p.platform, p.body, p.url, p.ref ?? null, p.userId, p.projectId, p.aiSuggestionId ?? null, Math.min(p.copiedAt ?? now, now), p.copiedAt ? now : null, now)
  return id
}
export function markPublishedPostDeleted(db: DB, platform: Platform, url: string, now = Date.now()): number {
  return stmt(db, "UPDATE created_posts SET status = 'deleted', updated_at = ? WHERE platform = ? AND url = ? AND status = 'published'").run(now, platform, url).changes
}
export function updatePublishedPostBody(db: DB, platform: Platform, url: string, body: string, now = Date.now()): number {
  return stmt(db, "UPDATE created_posts SET body = ?, updated_at = ? WHERE platform = ? AND url = ? AND status = 'published'").run(body, now, platform, url).changes
}
