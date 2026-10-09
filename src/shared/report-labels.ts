// Words and dates shared by the Reports screen, the dashboard and the
// exported files, so all three say the same thing.
import type { ReportAction, ReportCounts } from './types'

export const ACTION_LABEL: Record<ReportAction, string> = { comment: 'Comment', post: 'Post', post_edited: 'Post edited', post_deleted: 'Post deleted' }
export const STATUS_LABEL: Record<string, string> = {
  posted: 'Posted', failed: 'Failed', published: 'Published', deleted: 'Published, deleted later', live: 'Live', submitted: 'Being checked',
  removed: 'Removed by Reddit', unconfirmed: 'Not confirmed', edited: 'Edited', done: 'Deleted',
}
export const PROMOTION_TEXT: Record<string, string> = { non_promotional: 'No mention', subtle_promotion: 'Subtle mention', promotional: 'Recommends the project' }

// What each number means, in report order.
export const COUNT_LABEL: [keyof ReportCounts, string][] = [
  ['comments', 'Comments posted'], ['posts', 'Posts published'], ['edits', 'Posts edited'], ['deletes', 'Posts deleted'],
  ['postsRemoved', 'Removed by Reddit'], ['postsUnconfirmed', 'Reddit posts not confirmed'], ['commentsFailed', 'Comments failed'], ['postsFailed', 'Post actions failed'],
  ['fromAi', 'From an AI draft'], ['aiEdited', 'AI drafts edited before posting'], ['found', 'Posts found'], ['aiRequests', 'AI requests'],
]

export function emptyCounts(): ReportCounts {
  return { comments: 0, commentsFailed: 0, posts: 0, postsRemoved: 0, postsUnconfirmed: 0, postsFailed: 0, edits: 0, deletes: 0, fromAi: 0, aiEdited: 0, found: 0, aiRequests: 0 }
}

// "1 comment", "3 comments".
export const plural = (n: number, word: string): string => `${n} ${word}${n === 1 ? '' : 's'}`
// The problems among the counts, as a sentence part; '' when there are none.
export function problemsText(c: ReportCounts): string {
  return [c.commentsFailed && `${plural(c.commentsFailed, 'comment')} failed`, c.postsFailed && `${plural(c.postsFailed, 'post action')} failed`,
    c.postsRemoved && `${plural(c.postsRemoved, 'Reddit post')} removed`, c.postsUnconfirmed && `${plural(c.postsUnconfirmed, 'Reddit post')} not confirmed`].filter(Boolean).join(', ')
}

const pad = (n: number): string => String(n).padStart(2, '0')
// Local calendar day (this Mac's time zone): YYYY-MM-DD.
export function dayKey(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
// Start of the local day `offset` days from the day of `ms` (DST-safe).
export function startOfDay(ms: number, offset = 0): number {
  const d = new Date(ms)
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + offset).getTime()
}
// YYYY-MM-DD HH:mm, local time.
export function stamp(ms: number | null | undefined): string {
  if (!ms) return ''
  const d = new Date(ms)
  return `${dayKey(ms)} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
// "1 Oct 2026" style day for headings.
export function longDay(ms: number): string {
  return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })
}
// A report range [from, to) as people say it: the last day is to - 1 ms.
export function rangeText(from: number, to: number): string {
  const a = longDay(from)
  const b = longDay(to - 1)
  return a === b ? a : `${a} to ${b}`
}
