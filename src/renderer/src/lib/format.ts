import type { JobOutcome } from '@shared/types'

export function timeAgo(at?: number): string {
  if (!at) return 'never'
  const s = Math.round((Date.now() - at) / 1000)
  if (s < 45) return 'just now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m} min ago`
  const h = Math.round(m / 60)
  if (h < 24) return `${h} h ago`
  return new Date(at).toLocaleDateString()
}

export function when(postedAt: string, relativeTime: string): string {
  if (postedAt) { const d = new Date(postedAt); return Number.isNaN(d.getTime()) ? postedAt : d.toLocaleString() }
  return relativeTime ? `${relativeTime} ago` : 'date not shown'
}

// A failed write that may have reached the site (browser.js sets
// submissionPhase) must not be repeated blindly.
export function outcomeError(r: Extract<JobOutcome, { ok: false }>): string {
  const reached = r.submissionPhase === 'submit_clicked' || r.submissionPhase === 'verification'
  return `${r.error}${reached ? ' It may have been posted: check the site before trying again.' : ''}`
}

export const duration = (start?: number, end?: number): string => (start && end ? `${((end - start) / 1000).toFixed(1)} s` : '')

// Full local date and time, for tooltips.
export const exactTime = (at?: number): string => (at ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : '')
