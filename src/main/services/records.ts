// Keeps the records reports need, from finished jobs: comments (with their
// post and project), LinkedIn/X posts published, edited and deleted. Listening
// to the queue keeps the comment and publish code itself unchanged.
import type { Job, Platform } from '@shared/types'
import { db } from '../db'
import { insertPublishedPost, markPublishedPostDeleted, updatePublishedPostBody } from '../db/repos/created-posts'
import { getSuggestion } from '../db/repos/ai'
import { getPostRow, insertComment, setPostStatus } from '../db/repos/posts'
import { postEvents } from './events'
import { jobQueue } from './job-queue'
import { logError } from './logger'

const str = (v: unknown): string => (typeof v === 'string' ? v : '')

export function startRecording(): void {
  jobQueue().on('job', (job: Job) => {
    if (job.status !== 'succeeded' && job.status !== 'failed') return
    try { record(job) } catch (e) { logError(`Could not record ${job.kind} ${job.id}: ${(e as Error).message}`) }
  })
}

function record(job: Job): void {
  const ok = job.status === 'succeeded'
  const at = job.finishedAt ?? Date.now()
  const platform: Platform = job.platform
  if (job.kind === 'comment') {
    const postId = str(job.args.postId)
    const post = postId ? getPostRow(db(), postId) : undefined
    // Posted from an AI suggestion: keep which one, and whether it was edited.
    const suggestion = str(job.args.suggestionId) ? getSuggestion(db(), str(job.args.suggestionId)) : undefined
    const added = insertComment(db(), {
      userId: job.userId ?? null, projectId: job.projectId ?? post?.project_id ?? null, postId: post ? post.id : null, platform,
      postUrl: str(job.args.url), text: str(job.args.text), status: ok ? 'posted' : 'failed', jobId: job.id, error: job.error, at,
      suggestionId: suggestion ? suggestion.id : null, edited: suggestion ? str(job.args.text).trim() !== (suggestion.comment || '').trim() : null,
      // Analytics: the comment's own ID and link, when found right after posting.
      externalId: ok ? str((job.result as { commentId?: unknown } | undefined)?.commentId) || null : null,
      commentUrl: ok ? str((job.result as { commentUrl?: unknown } | undefined)?.commentUrl) || null : null,
    })
    if (added && post && ok) setPostStatus(db(), post.id, 'commented')
    if (added && post) postEvents.emit('changed', post.project_id)
  } else if (job.kind === 'publish' && ok && platform !== 'reddit') {
    const result = (job.result || {}) as { url?: string; ref?: string }
    if (result.url) insertPublishedPost(db(), { userId: job.userId ?? null, projectId: job.projectId ?? null, platform, body: str(job.args.text), url: result.url, ref: result.ref, aiSuggestionId: str(job.args.suggestionId) || null })
  } else if (job.kind === 'deletePost' && ok && platform !== 'reddit') {
    markPublishedPostDeleted(db(), platform, str(job.args.url))
  } else if (job.kind === 'editPost' && ok) {
    updatePublishedPostBody(db(), platform, str(job.args.url), str(job.args.newText))
  }
}
