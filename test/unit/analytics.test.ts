// Analytics: which posts and comments are tracked, when they are checked,
// what one check records, the daily limits, and the numbers the screen shows
// (N/A stays N/A, engagement gained per day, who sees what).
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { AnalyticsLimitsStatus, PublicUser } from '@shared/types'
import { startOfDay } from '@shared/report-labels'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import {
  addPostLink, analyticsUsage, commentsNeedingId, dueTargets, getTarget, nextCheckAt, otherCommentIds, pick, planDay, recordCheck, setCommentIdentity, setPostIdentity, syncCommentText, syncTargets, trackedPostIds, type TargetRow,
} from '../../src/main/db/repos/engagement'
import { findUserByEmail, insertUser, toPublicUser } from '../../src/main/db/repos/users'
import { buildAnalytics, dailyGains } from '../../src/main/services/analytics'

const H = 3_600_000
const DAY = 24 * H
const NOW = new Date(2026, 9, 13, 15).getTime()
const limits: AnalyticsLimitsStatus = { settings: { linkedinPerDay: 30, xPerDay: 60, redditPerDay: 50 }, usedToday: { linkedin: 0, reddit: 0, x: 0 } }
let admin: PublicUser
let member: PublicUser
const target = (kind: 'post' | 'comment', refId: string): TargetRow => db().prepare('SELECT * FROM engagement_targets WHERE kind = ? AND ref_id = ?').get(kind, refId) as TargetRow

function seed(): void {
  const d = db()
  for (const [id, role] of [['ada', 'admin'], ['max', 'member']] as const) insertUser(d, { id, email: `${id}@example.com`, name: id === 'ada' ? 'Ada Admin' : 'Max Member', passwordHash: 'x', role })
  admin = toPublicUser(findUserByEmail(d, 'ada@example.com')!)
  member = toPublicUser(findUserByEmail(d, 'max@example.com')!)
  d.prepare('INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run('pa', 'ada', 'Helpdesk')
  d.prepare('INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, 1, 1)').run('pm', 'max', 'Max project')
  const post = d.prepare(`INSERT INTO created_posts (id, platform, status, body, url, external_ref, user_id, project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  post.run('li1', 'linkedin', 'published', 'Our LinkedIn post', 'https://www.linkedin.com/feed/update/urn:li:activity:111/', null, 'ada', 'pa', NOW - 2 * DAY, NOW)
  post.run('x1', 'x', 'published', 'Our X post', 'https://x.com/me/status/222', null, 'ada', 'pa', NOW - 3 * H, NOW)
  post.run('rd1', 'reddit', 'live', 'Our Reddit post', 'https://www.reddit.com/r/test/comments/abc/', 't3_abc', 'max', 'pm', NOW - DAY / 2, NOW)
  post.run('rd2', 'reddit', 'removed', 'Removed one', null, 't3_zzz', 'max', 'pm', NOW - DAY, NOW)
  post.run('old', 'x', 'deleted', 'Deleted in the app', 'https://x.com/me/status/999', null, 'ada', 'pa', NOW - DAY, NOW)
  const comment = d.prepare(`INSERT INTO comments (id, user_id, project_id, platform, post_url, text, status, created_at, posted_at, external_id, comment_url, id_source) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  comment.run('c1', 'ada', 'pa', 'linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:111/', 'A comment', 'posted', NOW - DAY, NOW - DAY, 'urn:li:comment:(activity:111,5)', 'https://www.linkedin.com/feed/update/urn:li:activity:111/?commentUrn=x', 'captured')
  comment.run('c2', 'ada', 'pa', 'linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:333/', 'An older comment', 'posted', NOW - 5 * DAY, NOW - 5 * DAY, null, null, null)
  comment.run('c3', 'max', 'pm', 'x', 'https://x.com/them/status/444', 'Nice', 'posted', NOW - 2 * H, NOW - 2 * H, 'x:555', 'https://x.com/me/status/555', 'captured')
  comment.run('c4', 'ada', 'pa', 'reddit', 'https://www.reddit.com/r/x/comments/def/', 'Failed one', 'failed', NOW - H, null, null, null, null)
}

beforeAll(async () => { await initDatabase(mkdtempSync(join(tmpdir(), 'jsd-analytics-'))); seed() })
afterAll(() => closeDatabase())

describe('refresh schedule', () => {
  it('checks at 1 h, 6 h and 24 h, then daily, every 3 days, weekly, and stops after 90 days', () => {
    const p = NOW
    expect(nextCheckAt(p, p + 10 * 60_000)).toBe(p + H)
    expect(nextCheckAt(p, p + 2 * H)).toBe(p + 6 * H)
    expect(nextCheckAt(p, p + 7 * H)).toBe(p + DAY)
    expect(nextCheckAt(p, p + 2 * DAY)).toBe(p + 3 * DAY)          // middle jitter: exactly a day on
    expect(nextCheckAt(p, p + 10 * DAY)).toBe(p + 13 * DAY)
    expect(nextCheckAt(p, p + 40 * DAY)).toBe(p + 47 * DAY)
    expect(nextCheckAt(p, p + 91 * DAY)).toBeNull()
    const spread = nextCheckAt(p, p + 2 * DAY, 1)! - (p + 3 * DAY)
    expect(Math.abs(spread)).toBeLessThanOrEqual(0.1 * DAY)
  })
})

describe('tracked items', () => {
  it('tracks published posts and posted comments, not drafts, failures or deleted posts', () => {
    expect(syncTargets(db(), NOW)).toBe(6)                          // li1, x1, rd1, c1, c2, c3
    expect(syncTargets(db(), NOW)).toBe(0)
    expect(target('post', 'li1')).toMatchObject({ external_id: 'urn:li:activity:111', page_url: 'https://www.linkedin.com/feed/update/urn:li:activity:111/', state: 'active' })
    expect(target('post', 'x1').external_id).toBe('x:222')
    expect(target('post', 'rd1').external_id).toBe('t3_abc')
    expect(target('post', 'rd2')).toBeUndefined()
    expect(target('comment', 'c4')).toBeUndefined()
    // X replies are read on their own page; LinkedIn comments on their post.
    expect(target('comment', 'c3').page_url).toBe('https://x.com/me/status/555')
    expect(target('comment', 'c1').page_url).toBe('https://www.linkedin.com/feed/update/urn:li:activity:111/')
  })

  it('looks up an older comment once: an ID only for a single sure match, otherwise untrackable', () => {
    const need = commentsNeedingId(db(), 'linkedin', 5)
    expect(need.map((n) => n.commentId)).toEqual(['c2'])
    setCommentIdentity(db(), need[0].targetId, { reason: 'LinkedIn hides this comment on the post' }, NOW)
    expect(target('comment', 'c2')).toMatchObject({ state: 'untrackable', note: 'LinkedIn hides this comment on the post' })
    expect(db().prepare("SELECT id_source, id_note FROM comments WHERE id = 'c2'").get()).toEqual({ id_source: 'untrackable', id_note: 'LinkedIn hides this comment on the post' })
    expect(commentsNeedingId(db(), 'linkedin', 5)).toEqual([])
  })

  it('picks what fits in one job: as many posts and comments as the budget (LinkedIn pages shared by our post and our comments on it)', () => {
    const due = dueTargets(db(), 'linkedin', NOW + 30 * DAY, 10)
    expect(due.map((t) => t.ref_id).sort()).toEqual(['c1', 'li1'])
    expect(pick('linkedin', due, 4)).toMatchObject({ limit: 1 })         // the post and the comment share its page
    expect(pick('linkedin', due, 1).targets).toHaveLength(1)              // one item counts one, whatever the pages
    expect(pick('x', dueTargets(db(), 'x', NOW + DAY, 10), 1).limit).toBe(1)
  })
})

describe('a check', () => {
  it('saves a snapshot when the numbers change, and schedules the next check', () => {
    const t = target('post', 'li1')
    recordCheck(db(), t.id, { metrics: { likes: 5, replies: 2, shares: 0, views: 120, extra: { saves: 1 } }, source: 'post_analytics' }, NOW)
    recordCheck(db(), t.id, { metrics: { likes: 5, replies: 2, shares: 0, views: 120, extra: { saves: 1 } }, source: 'post_analytics' }, NOW + H)
    recordCheck(db(), t.id, { metrics: { likes: 9, replies: 3, shares: 1, views: 300, extra: { saves: 2 } }, source: 'post_analytics' }, NOW + DAY)
    const after = getTarget(db(), t.id)!
    expect(after).toMatchObject({ likes: 9, replies: 3, shares: 1, views: 300, checks: 3, misses: 0, state: 'active' })
    expect(after.next_check_at).toBeGreaterThan(NOW + DAY)
    expect((db().prepare('SELECT COUNT(*) AS n FROM engagement_snapshots WHERE target_id = ?').get(t.id) as { n: number }).n).toBe(2)
  })

  it('stops after three checks in a row that do not find it; "gone" stops at once; an error retries in an hour', () => {
    const x = target('post', 'x1')
    for (let i = 0; i < 2; i += 1) recordCheck(db(), x.id, { missing: 'not in the page data' }, NOW)
    expect(getTarget(db(), x.id)).toMatchObject({ state: 'active', misses: 2 })
    recordCheck(db(), x.id, { missing: 'not in the page data' }, NOW)
    expect(getTarget(db(), x.id)).toMatchObject({ state: 'gone', note: 'not in the page data' })
    const r = target('post', 'rd1')
    recordCheck(db(), r.id, { error: 'Reddit answered HTTP 503' }, NOW)
    expect(getTarget(db(), r.id)).toMatchObject({ state: 'active', next_check_at: NOW + H, note: 'Reddit answered HTTP 503' })
  })

  it('counts the day\'s use per post or comment checked, not per page (Rahul, 20 Nov)', () => {
    const job = db().prepare(`INSERT INTO jobs (id, kind, platform, label, args, status, background, created_at, result) VALUES (?, ?, 'linkedin', 'x', ?, ?, 1, ?, ?)`)
    job.run('j1', 'engagement', JSON.stringify({ items: [{}, {}], limit: 4 }), 'succeeded', NOW - H, JSON.stringify({ results: [], used: 3 }))   // 2 items, 3 pages: 2
    job.run('j2', 'findComment', JSON.stringify({ limit: 3 }), 'failed', NOW - 2 * H, null)                                                    // not found: 1
    job.run('j5', 'findComment', JSON.stringify({ limit: 3 }), 'succeeded', NOW - 2 * H, JSON.stringify({ found: 1, used: 2 }))                  // found: counted when read
    job.run('j6', 'findPosts', JSON.stringify({ wants: [{}, {}], limit: 3 }), 'succeeded', NOW - 2 * H, JSON.stringify({ results: [{ found: 1 }, { found: 0 }], used: 3 }))   // 1 not found
    job.run('j3', 'engagement', JSON.stringify({ items: [{}], limit: 4 }), 'succeeded', NOW - 2 * DAY, JSON.stringify({ used: 4 }))
    job.run('j4', 'discover', '{}', 'succeeded', NOW - H, JSON.stringify({ used: 9 }))
    expect(analyticsUsage(db(), 'linkedin', startOfDay(NOW))).toBe(4)
  })
})

describe('the analytics screen', () => {
  it('engagement gained per day: the change between readings, on the day of the later one', () => {
    const snaps = new Map([['a', [
      { at: NOW - 3 * DAY, likes: 2, replies: 0, shares: null, views: null, extra: {}, source: 'api' },
      { at: NOW - DAY, likes: 5, replies: 1, shares: null, views: null, extra: {}, source: 'api' },
      { at: NOW, likes: 4, replies: 1, shares: null, views: null, extra: {}, source: 'api' },
    ]]])
    const days = dailyGains(snaps, startOfDay(NOW, -1), startOfDay(NOW, 1), { likes: true, replies: true, shares: false, views: false })
    expect(days).toEqual([
      { key: '2026-10-12', likes: 3, replies: 1, shares: null, views: null },
      { key: '2026-10-13', likes: -1, replies: 0, shares: null, views: null },
    ])
  })

  it('administrators see everyone; members only their own; N/A stays N/A', () => {
    const q = { from: startOfDay(NOW, -29), to: startOfDay(NOW, 1) }
    const all = buildAnalytics(db(), admin, q, limits, NOW)
    expect(all.ok).toBe(true)
    if (!all.ok) return
    expect(all.value.items.map((i) => i.id).length).toBe(6)
    expect(all.value.untrackable).toBe(1)
    expect(all.value.totals).toMatchObject({ items: 5, tracked: 1, likes: 9, replies: 3, shares: 1, views: 300 })
    expect(all.value.byPlatform.map((g) => g.key)).toEqual(['linkedin', 'reddit', 'x'])
    const mine = buildAnalytics(db(), member, q, limits, NOW)
    if (!mine.ok) throw new Error(mine.error)
    expect(mine.value.items.every((i) => i.userId === 'max')).toBe(true)
    expect(mine.value.totals).toMatchObject({ likes: null, replies: null, shares: null, views: null })
    const posts = buildAnalytics(db(), admin, { ...q, kinds: ['comment'], platforms: ['x'] }, limits, NOW)
    if (!posts.ok) throw new Error(posts.error)
    expect(posts.value.items.map((i) => i.kind + ':' + i.platform)).toEqual(['comment:x'])
  })
})

describe('checking one day', () => {
  it('plans what was published that day: older comments to look up, items to read, recent readings skipped', () => {
    db().prepare(`INSERT INTO comments (id, user_id, project_id, platform, post_url, text, status, created_at, posted_at) VALUES ('c5', 'ada', 'pa', 'x', 'https://x.com/them/status/777', 'Older reply', 'posted', ?, ?)`).run(NOW - 2 * H, NOW - 2 * H)
    syncTargets(db(), NOW)
    const day = { from: startOfDay(NOW), to: startOfDay(NOW, 1) }
    const all = planDay(db(), { ...day, userId: null, now: NOW + DAY, freshMs: 30 * 60_000 })
    expect(all.x.find.map((f) => f.text)).toEqual(['Older reply'])
    expect(all.x.read.map((t) => t.ref_id)).toEqual(['c3'])                 // x1 is gone (three misses)
    expect(all.reddit.read.map((t) => t.ref_id)).toEqual(['rd1'])            // published earlier that day
    // Read a minute ago: skipped as fresh, unless forced.
    recordCheck(db(), target('comment', 'c3').id, { metrics: { likes: 1, replies: 0, shares: 0, views: 9 } }, NOW + DAY - 60_000)
    const again = planDay(db(), { ...day, userId: null, now: NOW + DAY, freshMs: 30 * 60_000 })
    expect([again.x.read.length, again.x.fresh]).toEqual([0, 1])
    expect(planDay(db(), { ...day, userId: null, now: NOW + DAY, freshMs: 0 }).x.read.map((t) => t.ref_id)).toEqual(['c3'])
    // A member: only their own.
    const mine = planDay(db(), { ...day, userId: 'max', now: NOW + DAY, freshMs: 0 })
    expect([mine.x.find.length, mine.x.read.map((t) => t.ref_id)]).toEqual([0, ['c3']])
    const yesterday = planDay(db(), { from: startOfDay(NOW, -1), to: startOfDay(NOW), userId: null, now: NOW, freshMs: 0 })
    expect(yesterday.linkedin.read.map((t) => t.ref_id)).toEqual(['c1'])
    // Last 7 days.
    const week = { from: startOfDay(NOW, -6), to: startOfDay(NOW, 1) }
    expect(planDay(db(), { ...week, userId: null, now: NOW + DAY, freshMs: 0 }).linkedin.read.map((t) => t.ref_id)).toContain('c1')   // the 7 days include yesterday
  })
})

describe('a reply posted by hand and edited on the site', () => {
  it('is looked up with when it was marked posted, skipping our comments already tracked on that post', () => {
    db().prepare(`INSERT INTO comments (id, user_id, project_id, platform, post_url, text, status, created_at, posted_at) VALUES ('c6', 'max', 'pm', 'x', 'https://x.com/them/status/444', 'Second reply', 'posted', ?, ?)`).run(NOW - H, NOW - H)
    syncTargets(db(), NOW)
    const find = planDay(db(), { from: startOfDay(NOW), to: startOfDay(NOW, 1), userId: 'max', now: NOW, freshMs: 0 }).x.find
    expect(find).toEqual([{ targetId: target('comment', 'c6').id, postUrl: 'https://x.com/them/status/444', text: 'Second reply', after: null, before: NOW - H }])
    expect(otherCommentIds(db(), 'c6')).toEqual(['x:555'])                   // c3, on the same post
  })

  it('found: tracked by its ID, and the saved text becomes the text on the site', () => {
    setCommentIdentity(db(), target('comment', 'c6').id, { id: 'x:666', url: 'https://x.com/me/status/666', text: 'Second reply, edited  on X' }, NOW)
    expect(db().prepare("SELECT text, external_id, id_source FROM comments WHERE id = 'c6'").get()).toEqual({ text: 'Second reply, edited on X', external_id: 'x:666', id_source: 'matched' })
    expect(target('comment', 'c6')).toMatchObject({ external_id: 'x:666', page_url: 'https://x.com/me/status/666', state: 'active' })
  })

  it('a later edit is picked up when its numbers are read; "edited" follows the AI suggestion it started from', () => {
    db().prepare("INSERT INTO ai_suggestions (id, kind, model, comment, created_at) VALUES ('s1', 'analysis', 'test', 'Nice', 1)").run()
    db().prepare("UPDATE comments SET suggestion_id = 's1', edited = 0 WHERE id = 'c3'").run()
    recordCheck(db(), target('comment', 'c3').id, { metrics: { likes: 2, replies: 0, shares: 0, views: 12 }, text: 'Nice, and thanks' }, NOW + 2 * DAY)
    expect(db().prepare("SELECT text, edited FROM comments WHERE id = 'c3'").get()).toEqual({ text: 'Nice, and thanks', edited: 1 })
    expect(syncCommentText(db(), 'c3', 'Nice,  and thanks')).toBe(false)     // same words and spacing: no change
    syncCommentText(db(), 'c3', 'Nice')
    expect(db().prepare("SELECT edited FROM comments WHERE id = 'c3'").get()).toEqual({ edited: 0 })
  })
})

describe('posts published by hand (Copy & open) without a link', () => {
  it('are tracked once found: looked for on Check, then read by their ID; not found means untrackable; a link added later tracks it', () => {
    const post = db().prepare(`INSERT INTO created_posts (id, platform, status, body, url, user_id, project_id, created_at, updated_at) VALUES (?, ?, 'published', ?, NULL, 'ada', 'pa', ?, ?)`)
    post.run('h1', 'linkedin', 'A post published by hand on LinkedIn.', NOW - H, NOW)
    post.run('h2', 'x', 'A post published by hand on X.', NOW - H, NOW)
    syncTargets(db(), NOW)
    expect(target('post', 'h1')).toMatchObject({ external_id: '', page_url: '', state: 'active', note: expect.stringMatching(/no link yet/) })
    const plan = planDay(db(), { from: startOfDay(NOW), to: startOfDay(NOW, 1), userId: null, now: NOW, freshMs: 0 })
    expect(plan.linkedin.findPosts).toEqual([{ targetId: target('post', 'h1').id, text: 'A post published by hand on LinkedIn.', after: null, before: NOW - H }])
    expect(plan.linkedin.read.some((t) => t.ref_id === 'h1')).toBe(false)
    expect(trackedPostIds(db(), 'linkedin')).toContain('urn:li:activity:111')            // li1, so a lookup never takes it
    setPostIdentity(db(), target('post', 'h1').id, { url: 'https://www.linkedin.com/feed/update/urn:li:activity:777/' }, NOW)
    expect(target('post', 'h1')).toMatchObject({ external_id: 'urn:li:activity:777', page_url: 'https://www.linkedin.com/feed/update/urn:li:activity:777/', state: 'active', note: null, next_check_at: NOW })
    expect(db().prepare("SELECT url FROM created_posts WHERE id = 'h1'").get()).toEqual({ url: 'https://www.linkedin.com/feed/update/urn:li:activity:777/' })
    setPostIdentity(db(), target('post', 'h2').id, { reason: 'not found among your latest posts' }, NOW)
    expect(target('post', 'h2')).toMatchObject({ state: 'untrackable', note: 'not found among your latest posts' })
    addPostLink(db(), 'h2', 'https://x.com/me/status/888', NOW)
    expect(target('post', 'h2')).toMatchObject({ external_id: 'x:888', state: 'active', note: null })
  })
})
