// The search period each platform's search URL carries (browser.js): X
// through its since: operator (a UTC date), LinkedIn its datePosted filter,
// Reddit its t= parameter. New projects use the last 7 days on all three.
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { NEW_PROJECT_FILTERS } from '@shared/types'

const require = createRequire(import.meta.url)
const { buildXSearchUrl, buildLinkedInSearchUrl, buildRedditSearchUrl } = require('../../automation/vendor/browser.js')
const q = (url: string, key: string): string | null => new URL(url).searchParams.get(key)
const NOW = Date.UTC(2026, 10, 10, 3, 30)   // 10 Nov 2026, 03:30 UTC

describe('search period', () => {
  it('X: since: the day 1, 7 or 30 days back; none for any time or a project saved without one', () => {
    expect(q(buildXSearchUrl('helpdesk backlog', { time: 'week', now: NOW }), 'q')).toBe('helpdesk backlog since:2026-11-03')
    expect(q(buildXSearchUrl('helpdesk', { time: 'day', now: NOW }), 'q')).toBe('helpdesk since:2026-11-09')
    expect(q(buildXSearchUrl('helpdesk', { time: 'month', now: NOW }), 'q')).toBe('helpdesk since:2026-10-11')
    expect(q(buildXSearchUrl('helpdesk', { time: 'all', now: NOW }), 'q')).toBe('helpdesk')
    expect(q(buildXSearchUrl('helpdesk', {}), 'q')).toBe('helpdesk')
    expect(q(buildXSearchUrl('helpdesk', { time: 'week', now: NOW }), 'f')).toBe('live')
  })

  it('new projects: past week on LinkedIn, week on Reddit and X', () => {
    expect(NEW_PROJECT_FILTERS).toEqual({ linkedin: { datePosted: 'past-week' }, reddit: { time: 'week' }, x: { time: 'week' } })
    expect(q(buildLinkedInSearchUrl('helpdesk', { datePosted: 'past-week' }), 'datePosted')).toBe('"past-week"')
    expect(buildRedditSearchUrl('helpdesk', { time: 'week' })).toMatch(/[?&]t=week\b/)
  })
})
