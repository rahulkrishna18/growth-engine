// Reddit posts published by the user in Chrome (was data/reddit-posts.json),
// stored in created_posts with platform 'reddit'.
import type { RedditPost, RedditPostStatus } from '@shared/types'
import { stmt, type DB } from '../database'

interface Row {
  id: string; status: string; subreddit: string | null; title: string; body: string; flair: string | null
  external_ref: string | null; url: string | null; author: string | null; removed_by: string | null; note: string | null
  prefilled: number | null; checks: number; created_at: number; opened_at: number | null; checked_at: number | null
  user_id?: string | null; project_id?: string | null; ai_suggestion_id?: string | null
}

const UPSERT = `
INSERT INTO created_posts (id, platform, status, subreddit, title, body, flair, external_ref, url, author, removed_by, note, prefilled, checks, created_at, opened_at, checked_at, updated_at, user_id, project_id, ai_suggestion_id)
VALUES (@id, 'reddit', @status, @subreddit, @title, @body, @flair, @external_ref, @url, @author, @removed_by, @note, @prefilled, @checks, @created_at, @opened_at, @checked_at, @updated_at, @user_id, @project_id, @ai_suggestion_id)
ON CONFLICT (id) DO UPDATE SET
  status = excluded.status, subreddit = excluded.subreddit, title = excluded.title, body = excluded.body, flair = excluded.flair,
  external_ref = excluded.external_ref, url = excluded.url, author = excluded.author, removed_by = excluded.removed_by,
  note = excluded.note, prefilled = excluded.prefilled, checks = excluded.checks, opened_at = excluded.opened_at,
  checked_at = excluded.checked_at, updated_at = excluded.updated_at, user_id = excluded.user_id, project_id = excluded.project_id, ai_suggestion_id = excluded.ai_suggestion_id`

export function toRedditRow(p: RedditPost, now: number) {
  return {
    id: p.id, status: p.status, subreddit: p.subreddit, title: p.title || '', body: p.text || '', flair: p.flair || null,
    external_ref: p.thingId ?? null, url: p.url ?? null, author: p.author ?? null, removed_by: p.removedBy ?? null,
    note: p.note ?? null, prefilled: p.prefilled === undefined ? null : p.prefilled ? 1 : 0, checks: p.checks || 0,
    created_at: p.createdAt, opened_at: p.openedAt ?? null, checked_at: p.checkedAt ?? null, updated_at: now,
    user_id: p.userId ?? null, project_id: p.projectId ?? null, ai_suggestion_id: p.aiSuggestionId ?? null,
  }
}

function fromRow(r: Row): RedditPost {
  const post: RedditPost = {
    id: r.id, status: r.status as RedditPostStatus, subreddit: r.subreddit || '', title: r.title, text: r.body,
    flair: r.flair || '', createdAt: r.created_at, openedAt: r.opened_at ?? r.created_at, checks: r.checks,
  }
  if (r.user_id) post.userId = r.user_id
  if (r.project_id) post.projectId = r.project_id
  if (r.ai_suggestion_id) post.aiSuggestionId = r.ai_suggestion_id
  if (r.external_ref) post.thingId = r.external_ref
  if (r.url) post.url = r.url
  if (r.author) post.author = r.author
  if (r.removed_by) post.removedBy = r.removed_by
  if (r.note) post.note = r.note
  if (r.prefilled !== null) post.prefilled = !!r.prefilled
  if (r.checked_at !== null) post.checkedAt = r.checked_at
  return post
}

export function upsertRedditPost(db: DB, post: RedditPost, now = Date.now()): void { stmt(db, UPSERT).run(toRedditRow(post, now)) }

// Newest first.
export function recentRedditPosts(db: DB, limit: number): RedditPost[] {
  return (stmt(db, "SELECT * FROM created_posts WHERE platform = 'reddit' ORDER BY created_at DESC, rowid DESC LIMIT ?").all(limit) as Row[]).map(fromRow)
}

// A draft that was open when the app closed: Chrome is gone, so the ID is unknown.
export function markOpenDraftsUnconfirmed(db: DB, note: string, now: number): number {
  return stmt(db, "UPDATE created_posts SET status = 'unconfirmed', note = ?, updated_at = ? WHERE platform = 'reddit' AND status = 'draft_open'").run(note, now).changes
}
