// Posting limits: per platform, comments 5 a day and 5 minutes apart, posts 5
// a day and 10 minutes apart (Reddit posts: drafts opened in Chrome).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import { checkWriteLimit, writeLimitState } from '../../src/main/services/write-limits'

const MIN = 60_000
// 15 Oct 2026, 15:00 local.
const NOW = new Date(2026, 9, 15, 15).getTime()
let n = 0
function job(platform: string, kind: string, at: number, status = 'succeeded', phase: string | null = null): void {
  db().prepare(`INSERT INTO jobs (id, kind, platform, label, args, status, background, created_at, submission_phase) VALUES (?, ?, ?, 'x', '{}', ?, 0, ?, ?)`)
    .run(`j${++n}`, kind, platform, status, at, phase)
}
function redditDraft(at: number, status: string): void {
  db().prepare(`INSERT INTO created_posts (id, platform, status, title, created_at, opened_at, updated_at) VALUES (?, 'reddit', ?, 't', ?, ?, ?)`).run(`r${++n}`, status, at, at, at)
}

beforeAll(async () => { await initDatabase(mkdtempSync(join(tmpdir(), 'jsd-limits-'))) })
afterAll(() => closeDatabase())
beforeEach(() => { db().exec('DELETE FROM jobs; DELETE FROM created_posts') })

describe('posting limits', () => {
  it('comments: 5 minutes apart, per platform', () => {
    job('linkedin', 'comment', NOW - 2 * MIN)
    const s = writeLimitState(db(), 'linkedin', 'comment', NOW)
    expect(s).toMatchObject({ used: 1, limit: 5, reason: 'cooldown', nextAt: NOW + 3 * MIN })
    expect(checkWriteLimit(db(), 'linkedin', 'comment', NOW)).toMatchObject({ ok: false, code: 'WRITE_LIMIT' })
    expect(checkWriteLimit(db(), 'linkedin', 'comment', NOW + 3 * MIN).ok).toBe(true)
    expect(checkWriteLimit(db(), 'x', 'comment', NOW).ok).toBe(true)        // other platforms are separate
    expect(checkWriteLimit(db(), 'linkedin', 'post', NOW).ok).toBe(true)    // and posts are separate from comments
  })

  it('comments: 5 a day, then not until midnight', () => {
    for (let i = 0; i < 5; i += 1) job('x', 'comment', NOW - (60 + i * 10) * MIN)
    const s = writeLimitState(db(), 'x', 'comment', NOW)
    expect(s).toMatchObject({ used: 5, reason: 'daily', nextAt: new Date(2026, 9, 16).getTime() })
    expect(checkWriteLimit(db(), 'x', 'comment', NOW)).toMatchObject({ ok: false, error: expect.stringContaining('resets at midnight') })
    // Yesterday's do not count.
    db().exec('DELETE FROM jobs')
    for (let i = 0; i < 5; i += 1) job('x', 'comment', new Date(2026, 9, 14, 18 + i).getTime())
    expect(writeLimitState(db(), 'x', 'comment', NOW)).toMatchObject({ used: 0, reason: null })
  })

  it('counts what may have reached the site; not what never left', () => {
    job('linkedin', 'comment', NOW - 60 * MIN, 'failed', 'submit_clicked')   // may be posted: counts
    job('linkedin', 'comment', NOW - 50 * MIN, 'failed', null)               // refused before sending: no
    job('linkedin', 'comment', NOW - 40 * MIN, 'cancelled')                  // never ran: no
    job('linkedin', 'comment', NOW - 30 * MIN, 'queued')                     // waiting to run: counts
    expect(writeLimitState(db(), 'linkedin', 'comment', NOW).used).toBe(2)
  })

  it('posts: 10 minutes apart, 5 a day; Reddit counts drafts opened in Chrome, not cancelled ones', () => {
    job('linkedin', 'publish', NOW - 6 * MIN)
    expect(writeLimitState(db(), 'linkedin', 'post', NOW)).toMatchObject({ reason: 'cooldown', nextAt: NOW + 4 * MIN })
    redditDraft(NOW - 5 * MIN, 'cancelled')
    expect(checkWriteLimit(db(), 'reddit', 'post', NOW).ok).toBe(true)
    redditDraft(NOW - 5 * MIN, 'live')
    expect(writeLimitState(db(), 'reddit', 'post', NOW)).toMatchObject({ used: 1, reason: 'cooldown', nextAt: NOW + 5 * MIN })
    for (let i = 0; i < 4; i += 1) redditDraft(NOW - (100 + i * 20) * MIN, 'unconfirmed')
    expect(writeLimitState(db(), 'reddit', 'post', NOW + 20 * MIN)).toMatchObject({ used: 5, reason: 'daily' })
  })
})
