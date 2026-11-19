// Phase 6: reports and the dashboard (what is counted, by when it happened,
// who sees what), the CSV and PDF page, and the inbox's AI filters.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { PublicUser, ReportRow } from '@shared/types'
import { startOfDay } from '@shared/report-labels'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import { insertSuggestion } from '../../src/main/db/repos/ai'
import { queryPosts } from '../../src/main/db/repos/posts'
import { findUserByEmail, insertUser, toPublicUser } from '../../src/main/db/repos/users'
import { csvCell, reportCsv, reportHtml } from '../../src/main/services/report-files'
import { buildDashboard, buildReport } from '../../src/main/services/reports'

// "Now" is 8 Oct 2026 15:00 local time; D(n, h) is n days from then at h:00.
const NOW = new Date(2026, 9, 8, 15).getTime()
const D = (n: number, h: number): number => new Date(2026, 9, 8 + n, h).getTime()
const week = { from: startOfDay(NOW, -6), to: startOfDay(NOW, 1) }
const tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
let admin: PublicUser
let member: PublicUser

function seed(): void {
  const d = db()
  for (const [id, role] of [['ada', 'admin'], ['max', 'member']] as const) insertUser(d, { id, email: `${id}@example.com`, name: id === 'ada' ? 'Ada Admin' : 'Max Member', passwordHash: 'x', role })
  admin = toPublicUser(findUserByEmail(d, 'ada@example.com')!)
  member = toPublicUser(findUserByEmail(d, 'max@example.com')!)
  const project = d.prepare('INSERT INTO projects (id, user_id, name, created_at, updated_at, deleted_at) VALUES (?, ?, ?, 1, 1, ?)')
  project.run('pa', 'ada', 'Helpdesk Copilot', null)
  project.run('pm', 'max', 'Max Project', null)
  project.run('pd', 'ada', 'Old Project', D(-1, 0))
  const post = d.prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, content_hash, first_seen_at, fetched_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`)
  post.run('post1', 'ada', 'pa', 'linkedin', 'li:1', 'https://www.linkedin.com/feed/update/urn:li:activity:1', 'Title <script>alert(1)</script>', 'Our backlog keeps growing.', 'Asha', 'h1', D(-3, 10), D(-3, 10))
  post.run('post2', 'max', 'pm', 'reddit', 't3_2', 'https://www.reddit.com/r/sysadmin/comments/2', 'Helpdesk for five?', 'Small team.', 'u/quiet', 'h2', D(-1, 9), D(-1, 9))
  post.run('post3', 'ada', 'pa', 'x', 'x:3', 'https://x.com/a/status/3', '', 'Old post', 'Dev', 'h3', D(-20, 9), D(-20, 9))
  d.prepare("UPDATE discovered_posts SET match_score = 85, match_why = 'Asks about a backlog.' WHERE id = 'post1'").run()
  const s = (row: Record<string, unknown>, at: number): string => insertSuggestion(d, { model: 'm', ...row } as Parameters<typeof insertSuggestion>[1], tokens, at)
  const s1 = s({ kind: 'analysis', post_id: 'post1', project_id: 'pa', user_id: 'ada', platform: 'linkedin', summary: 'Sum1', why_post: 'Why1', fit_strength: 'strong', relevance_score: 80, comment: 'Draft1', why_comment: 'WC1', promotion_type: 'non_promotional', angle: 'answer' }, D(-2, 10))
  const s2 = s({ kind: 'analysis', post_id: 'post2', project_id: 'pm', user_id: 'max', platform: 'reddit', summary: 'Sum2', why_post: 'Why2', fit_strength: 'moderate', relevance_score: 60, comment: 'Draft2', why_comment: 'WC2', promotion_type: 'subtle_promotion', angle: 'answer' }, D(-1, 10))
  const s3 = s({ kind: 'post_draft', project_id: 'pa', user_id: 'ada', platform: 'linkedin', post_title: '', post_body: 'AI LinkedIn post', why_comment: 'Why the draft', promotion_type: 'non_promotional' }, D(0, 9) - 60_000)
  const s4 = s({ kind: 'post_draft', project_id: 'pm', user_id: 'max', platform: 'reddit', post_title: 'T', post_body: 'B', promotion_type: 'non_promotional' }, D(-1, 8))
  const comment = d.prepare(`INSERT INTO comments (id, user_id, project_id, post_id, platform, post_url, text, status, job_id, error_message, created_at, posted_at, suggestion_id, edited)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  comment.run('c1', 'ada', 'pa', 'post1', 'linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:1', 'Final 1, with "quotes"\nand a second line', 'posted', 'jc1', null, D(0, 11), D(0, 11), s1, 1)
  comment.run('c2', 'max', 'pm', 'post2', 'reddit', 'https://www.reddit.com/r/sysadmin/comments/2', 'Draft2', 'posted', 'jc2', null, D(-1, 12), D(-1, 12), s2, 0)
  comment.run('c3', 'ada', 'pa', 'post3', 'x', 'https://x.com/a/status/3', '=HYPERLINK("http://example.com")', 'failed', 'jc3', 'Not signed in to X.', D(-5, 9), null, null, null)
  comment.run('c4', 'ada', 'pa', 'post3', 'x', 'https://x.com/a/status/3', 'Long ago', 'posted', 'jc4', null, D(-40, 9), D(-40, 9), null, null)
  const created = d.prepare(`INSERT INTO created_posts (id, platform, status, subreddit, title, body, url, removed_by, created_at, updated_at, user_id, project_id, ai_suggestion_id)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  created.run('cp1', 'linkedin', 'published', null, '', 'AI LinkedIn post', 'https://www.linkedin.com/feed/update/urn:li:activity:9', null, D(0, 9), D(0, 9), 'ada', 'pa', s3)
  created.run('cp2', 'x', 'deleted', null, '', 'X post', 'https://x.com/a/status/2', null, D(-2, 9), D(-1, 9), 'ada', 'pd', null)
  created.run('cp3', 'reddit', 'live', 'test', 'T', 'B edited', 'https://www.reddit.com/r/test/comments/cp3', null, D(-1, 9), D(-1, 9), 'max', 'pm', s4)
  created.run('cp4', 'reddit', 'removed', 'test', 'Removed one', 'Body', 'https://www.reddit.com/r/test/comments/cp4', 'reddit', D(-3, 9), D(-3, 9), 'max', 'pm', null)
  created.run('cp5', 'reddit', 'draft_open', 'test', 'Still open', 'Body', null, null, D(0, 8), D(0, 8), 'max', 'pm', null)
  created.run('cp6', 'reddit', 'cancelled', 'test', 'Cancelled', 'Body', null, null, D(0, 8), D(0, 8), 'ada', 'pa', null)
  const job = d.prepare('INSERT INTO jobs (id, kind, platform, label, args, status, created_at, finished_at, error_message, user_id, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
  job.run('j1', 'deletePost', 'x', 'Delete', JSON.stringify({ url: 'https://x.com/a/status/2' }), 'succeeded', D(-1, 9) - 5000, D(-1, 9), null, 'ada', null)
  job.run('j2', 'editPost', 'linkedin', 'Edit', JSON.stringify({ url: 'https://www.linkedin.com/feed/update/urn:li:activity:9', newText: 'Edited text' }), 'succeeded', D(0, 10) - 5000, D(0, 10), null, 'ada', 'pa')
  job.run('j3', 'publish', 'x', 'Publish', JSON.stringify({ text: 'tried' }), 'failed', D(-6, 9) - 5000, D(-6, 9), 'Rate limited', 'ada', 'pa')
  job.run('j4', 'comment', 'linkedin', 'Comment', JSON.stringify({ url: 'u', text: 't' }), 'succeeded', D(0, 11) - 5000, D(0, 11), null, 'ada', 'pa')
}

beforeAll(async () => { await initDatabase(mkdtempSync(join(tmpdir(), 'jsd-reports-'))); seed() })
afterAll(() => closeDatabase())

const ids = (rows: ReportRow[]): string[] => rows.map((r) => r.id).sort()

describe('reports', () => {
  it('administrator, last 7 days: every kind of action, by when it happened', () => {
    const r = buildReport(db(), admin, week, undefined, NOW)
    if (!r.ok) throw new Error(r.error)
    expect(ids(r.value.rows)).toEqual(['comment:c1', 'comment:c2', 'comment:c3', 'job:j1', 'job:j2', 'job:j3', 'post:cp1', 'post:cp2', 'post:cp3', 'post:cp4'])
    expect(r.value.totals).toEqual({ comments: 2, commentsFailed: 1, posts: 3, postsRemoved: 1, postsUnconfirmed: 0, postsFailed: 1, edits: 1, deletes: 1, fromAi: 4, aiEdited: 2, found: 2, aiRequests: 4 })
    expect(r.value.rows[0].id).toBe('comment:c1') // newest first
    expect(r.value.byPlatform.map((g) => g.key)).toEqual(['linkedin', 'reddit', 'x'])
    expect(r.value.byProject.find((g) => g.key === 'pd')).toMatchObject({ label: 'Old Project (deleted)', counts: { posts: 1, deletes: 1 } })
    expect(r.value.byUser.map((g) => g.label).sort()).toEqual(['Ada Admin', 'Max Member'])
    expect(r.value.scope).toBe('All projects · all platforms · everyone')
  })

  it('rows carry the post replied to, the AI reasons, the draft and whether it was edited', () => {
    const r = buildReport(db(), admin, week, undefined, NOW)
    if (!r.ok) throw new Error(r.error)
    const by = (id: string): ReportRow => r.value.rows.find((x) => x.id === id)!
    expect(by('comment:c1')).toMatchObject({ match: { score: 85, why: 'Asks about a backlog.' }, aiDraft: 'Draft1', whyComment: 'WC1', edited: true, replyTo: { author: 'Asha', foundAt: D(-3, 10) }, projectName: 'Helpdesk Copilot', userName: 'Ada Admin' })
    expect(by('comment:c2')).toMatchObject({ edited: false, promotionType: 'subtle_promotion' })
    expect(by('comment:c3')).toMatchObject({ ok: false, status: 'failed', edited: null, error: 'Not signed in to X.' })
    expect(by('post:cp1')).toMatchObject({ edited: false, aiDraft: 'AI LinkedIn post', whyComment: 'Why the draft', status: 'published' })
    expect(by('post:cp3')).toMatchObject({ edited: true, aiDraft: 'T\n\nB', community: 'test' })
    expect(by('post:cp4')).toMatchObject({ ok: false, status: 'removed', error: 'Removed by reddit' })
    expect(by('job:j1')).toMatchObject({ action: 'post_deleted', status: 'done', projectName: 'Old Project (deleted)', text: 'X post' })
    expect(by('job:j2')).toMatchObject({ action: 'post_edited', status: 'edited', text: 'Edited text' })
    expect(by('job:j3')).toMatchObject({ action: 'post', ok: false, status: 'failed', error: 'Rate limited', text: 'tried' })
  })

  it('a comment counts on the day it was posted, not the day its post was found', () => {
    const foundDay = buildReport(db(), admin, { from: startOfDay(NOW, -3), to: startOfDay(NOW, -2) }, undefined, NOW)
    const today = buildReport(db(), admin, { from: startOfDay(NOW), to: startOfDay(NOW, 1) }, undefined, NOW)
    if (!foundDay.ok || !today.ok) throw new Error('report failed')
    expect(ids(foundDay.value.rows)).toEqual(['post:cp4'])
    expect(foundDay.value.totals).toMatchObject({ comments: 0, found: 1 })
    expect(ids(today.value.rows)).toEqual(['comment:c1', 'job:j2', 'post:cp1'])
    expect(today.value.byDay.map((g) => g.key)).toEqual(['2026-10-08'])
  })

  it('members see only their own actions, whatever they ask for', () => {
    const own = buildReport(db(), member, { ...week, userId: 'ada' }, undefined, NOW)
    if (!own.ok) throw new Error(own.error)
    expect(ids(own.value.rows)).toEqual(['comment:c2', 'post:cp3', 'post:cp4'])
    expect(own.value.totals).toMatchObject({ comments: 1, posts: 1, postsRemoved: 1, fromAi: 2, aiEdited: 1, found: 1, aiRequests: 2 })
    expect(own.value.query.userId).toBeUndefined()
    expect(own.value.scope).toContain('Max Member')
    expect(buildReport(db(), member, { ...week, projectId: 'pa' }, undefined, NOW)).toMatchObject({ ok: false })
  })

  it('administrators narrow it down by person, project (deleted ones too) and platform', () => {
    const max = buildReport(db(), admin, { ...week, userId: 'max' }, undefined, NOW)
    const old = buildReport(db(), admin, { ...week, projectId: 'pd' }, undefined, NOW)
    const reddit = buildReport(db(), admin, { ...week, platforms: ['reddit'] }, undefined, NOW)
    if (!max.ok || !old.ok || !reddit.ok) throw new Error('report failed')
    expect(ids(max.value.rows)).toEqual(['comment:c2', 'post:cp3', 'post:cp4'])
    expect(ids(old.value.rows)).toEqual(['job:j1', 'post:cp2'])
    expect(old.value.scope).toBe('Old Project (deleted) · all platforms · everyone')
    expect(ids(reddit.value.rows)).toEqual(['comment:c2', 'post:cp3', 'post:cp4'])
    expect(reddit.value.byPlatform.map((g) => g.key)).toEqual(['reddit'])
    expect(buildReport(db(), admin, { ...week, userId: 'nobody' })).toMatchObject({ ok: false })
  })

  it('checks the range; the action list can be limited, the counts never are', () => {
    expect(buildReport(db(), admin, { from: week.to, to: week.from })).toMatchObject({ ok: false })
    expect(buildReport(db(), admin, { from: 0, to: 4 * 366 * 86_400_000 })).toMatchObject({ ok: false })
    expect(buildReport(db(), admin, {})).toMatchObject({ ok: false })
    const limited = buildReport(db(), admin, week, 2, NOW)
    if (!limited.ok) throw new Error(limited.error)
    expect(limited.value.rows).toHaveLength(2)
    expect(limited.value.truncated).toBe(true)
    expect(limited.value.totals.comments).toBe(2)
  })
})

describe('report files', () => {
  it('CSV: byte-order mark, one row per action, quoting, formulas made text', () => {
    const r = buildReport(db(), admin, week, undefined, NOW)
    if (!r.ok) throw new Error(r.error)
    const csv = reportCsv(r.value)
    expect(csv.startsWith('\uFEFFDate and time,Action,Status,Platform,Project,Person,Link')).toBe(true)
    expect(csv.split('\r\n').filter((l) => /^\d{4}-\d\d-\d\d \d\d:\d\d,/.test(l))).toHaveLength(10)
    expect(csv).toContain('"Final 1, with ""quotes""\nand a second line"')
    expect(csv).toContain(`"'=HYPERLINK(""http://example.com"")"`)
    expect(csv).toContain('Replied to: match score,Replied to: why it matches')
    expect(csv).toContain('Strong match · 85,Asks about a backlog.')
    expect(csv).not.toContain('Why this post')
    expect(csvCell('-1')).toBe("'-1")
    expect(csvCell('@me')).toBe("'@me")
    expect(csvCell('plain')).toBe('plain')
  })
  it('PDF page: every value escaped, no scripts, counts and actions listed', () => {
    const r = buildReport(db(), admin, week, undefined, NOW)
    if (!r.ok) throw new Error(r.error)
    const html = reportHtml(r.value)
    expect(html).not.toContain('<script>')
    expect(html).toContain('Title &lt;script&gt;alert(1)&lt;/script&gt;')
    expect(html).toContain("default-src 'none'")
    expect(html).toContain('Actions (10)')
    expect((html.match(/class="entry"/g) || []).length).toBe(10)
    expect(html).toContain('By person')
    expect(html).toContain('Strong match · 85</span> Why it matches: Asks about a backlog.')
    expect(html).not.toContain('Why this post')
  })
})

describe('dashboard', () => {
  it('7 and 30 days, the 7 before, every day of the 30, what is waiting', () => {
    const r = buildDashboard(db(), admin, null, NOW)
    if (!r.ok) throw new Error(r.error)
    const week7 = buildReport(db(), admin, week, undefined, NOW)
    if (!week7.ok) throw new Error(week7.error)
    expect(r.value.last7).toEqual(week7.value.totals)
    expect(r.value.last30).toMatchObject({ comments: 2, found: 3 }) // post3 was found 20 days ago; c4 (40 days) is out
    expect(r.value.previous7).toMatchObject({ comments: 0, posts: 0, found: 0 })
    expect(r.value.days).toHaveLength(30)
    expect(r.value.days[29].key).toBe('2026-10-08')
    expect(r.value.days[29].counts).toMatchObject({ comments: 1, posts: 1, edits: 1 })
    expect(r.value.recent[0].id).toBe('comment:c1')
    expect(r.value.waiting).toEqual({ newPosts: 3, withDraft: 2 })
    const mine = buildDashboard(db(), member, null, NOW)
    if (!mine.ok) throw new Error(mine.error)
    expect(mine.value.waiting).toEqual({ newPosts: 1, withDraft: 1 })
    expect(mine.value.recent.every((x) => x.userId === 'max')).toBe(true)
    expect(buildDashboard(db(), member, 'pa', NOW)).toMatchObject({ ok: false })
  })
})

describe('inbox AI filters', () => {
  it('has a draft or not, mentions; best fit first; unknown values (and the old fit filters) ignored', () => {
    const q = (extra: Record<string, unknown>): string[] => queryPosts(db(), { projectId: 'pa', status: 'all', ...extra }).items.map((p) => p.id)
    expect(q({ ai: 'drafted' })).toEqual(['post1'])
    expect(q({ ai: 'not_drafted' })).toEqual(['post3'])
    expect(q({ ai: 'strong' }).sort()).toEqual(['post1', 'post3'])   // replaced by the match filter (T02)
    expect(q({ ai: 'mentions' })).toEqual([])
    insertSuggestion(db(), { kind: 'analysis', post_id: 'post3', project_id: 'pa', model: 'm', fit_strength: 'weak', relevance_score: 95, comment: 'c', promotion_type: 'subtle_promotion' } as Parameters<typeof insertSuggestion>[1], tokens, D(0, 12))
    expect(q({ ai: 'mentions' })).toEqual(['post3'])
    expect(q({ sort: 'fit' })).toEqual(['post3', 'post1'])
    expect(q({ ai: '__proto__', sort: 'constructor' }).sort()).toEqual(['post1', 'post3'])
  })
})
