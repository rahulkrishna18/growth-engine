// Words for the posting limits (comments: 5 a day, 5 min apart; posts: 5 a
// day, 10 min apart; per platform). The main process enforces them; this only
// tells people before they click.
import { PLATFORM_LABEL, type Platform, type WriteKind, type WriteLimitState, type WriteLimitsStatus } from '@shared/types'

const clock = (ms: number): string => new Date(ms).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })
const inMinutes = (ms: number): string => { const m = Math.max(1, Math.ceil(ms / 60_000)); return `${m} min` }

export function limitOf(limits: WriteLimitsStatus | null, platform: Platform, kind: WriteKind): WriteLimitState | null {
  return limits ? limits.platforms[platform][kind] : null
}

// Why the next one is not allowed yet, or null when it is.
export function blockedText(s: WriteLimitState | null, platform: Platform, kind: WriteKind, now = Date.now()): string | null {
  if (!s || !s.reason || s.nextAt === null || s.nextAt <= now) return null
  const what = kind === 'comment' ? 'comments' : 'posts'
  if (s.reason === 'daily') return `Today's ${s.limit} ${PLATFORM_LABEL[platform]} ${what} are used · resets at midnight`
  return `Next ${PLATFORM_LABEL[platform]} ${kind} at ${clock(s.nextAt)} (in ${inMinutes(s.nextAt - now)})`
}

// "3 of 5 left today"
export function leftText(s: WriteLimitState | null, kind: WriteKind): string {
  if (!s) return ''
  const left = Math.max(0, s.limit - s.used)
  return `${left} of ${s.limit} ${kind === 'comment' ? 'comments' : 'posts'} left today`
}
