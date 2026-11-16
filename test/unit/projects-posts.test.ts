// Phases 2 and 3 data layer: users, projects, discovered posts, comments.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { CleanPost } from '@shared/normalize'
import type { ProjectInput, PublicUser } from '@shared/types'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import { openDatabase } from '../../src/main/db/database'
import { LATEST_VERSION } from '../../src/main/db/migrations'
import { applyRedditCounts, getPost, insertComment, queryPosts, setPostStatus, upsertPosts, type IncomingPost } from '../../src/main/db/repos/posts'
import { claimUnownedRecords, deleteExpiredSessions, findLiveSession, findUserByEmail, insertSession, insertUser, toPublicUser } from '../../src/main/db/repos/users'
import { SQL_001_CORE } from '../../src/main/db/schema'
import { cleanProjectInput, createProject, currentProjectId, deleteProject, discoveryConfig, listProjects, projectFor, updateProject } from '../../src/main/services/projects'

const dir = (): string => mkdtempSync(join(tmpdir(), 'jsd-p3-'))
const user = (id: string, role: 'admin' | 'member'): PublicUser => {
  insertUser(db(), { id, email: `${id}@example.com`, name: id.toUpperCase(), passwordHash: 'x', role })
  return toPublicUser(findUserByEmail(db(), `${id}@example.com`)!)
}
const input = (over: Partial<ProjectInput> = {}): Partial<ProjectInput> => ({
  name: '  Helpdesk   Copilot ', description: 'd', matchingMode: 'strict', requiredKeywordGroups: [['helpdesk', 'Helpdesk', ' support '], []], excludeKeywords: ['hiring', 'HIRING'],
  platforms: {
    reddit: { platform: 'reddit', enabled: true, searchQueries: ['helpdesk software, recommendations', ''], requiredKeywordGroups: [['small team']], excludeKeywords: ['meme'], filters: { sort: 'bogus', time: 'month', limit: 500 } },
    linkedin: { platform: 'linkedin', enabled: false, searchQueries: [], requiredKeywordGroups: [], excludeKeywords: [], filters: {} },
    x: { platform: 'x', enabled: true, searchQueries: ['helpdesk'], requiredKeywordGroups: [], excludeKeywords: [], filters: { order: 'top' } },
  },
  ...over,
})
const post = (externalId: string, over: Partial<CleanPost> = {}, rest: Partial<IncomingPost> = {}): IncomingPost => ({
  externalId, url: `https://example.com/${externalId}`, title: '', body: `Body of ${externalId} about helpdesk tickets`, author: 'A', authorHeadline: '', community: '',
  postedAtApprox: false, relativeTime: '', counts: { likes: null, comments: null, shares: null, views: null }, query: 'q',
  rawBody: 'raw', contentHash: `hash-${externalId}`, keywordMatches: [['helpdesk']], ...over, ...rest,
})

beforeEach(async () => { await initDatabase(dir()) })
afterEach(() => closeDatabase())

describe('migrations 3 and 4', () => {
  it('reach the latest version and copy earlier comments and posts into their tables', async () => {
    closeDatabase()
    const d = dir()
    const v1 = openDatabase(join(d, 'app.db'))
    v1.exec(SQL_001_CORE)
    v1.prepare(`INSERT INTO jobs (id, kind, platform, label, args, status, created_at, finished_at, result) VALUES
      ('c1', 'comment', 'x', 'l', '{"url":"https://x.com/a/status/1","text":"Nice"}', 'succeeded', 1, 2, '{"ok":true}'),
      ('c2', 'comment', 'linkedin', 'l', '{"url":"https://li/p","text":"Hm"}', 'failed', 3, 4, NULL),
      ('p1', 'publish', 'linkedin', 'l', '{"text":"Hello world"}', 'succeeded', 5, 6, '{"url":"https://www.linkedin.com/feed/update/urn:li:activity:9/"}'),
      ('d1', 'discover', 'x', 'l', '{}', 'succeeded', 7, 8, '{"posts":[]}')`).run()
    v1.pragma('user_version = 2')
    v1.close()
    const r = await initDatabase(d)
    expect(r.to).toBe(LATEST_VERSION)
    expect(db().prepare('SELECT platform, post_url, text, status, posted_at FROM comments ORDER BY created_at').all()).toEqual([
      { platform: 'x', post_url: 'https://x.com/a/status/1', text: 'Nice', status: 'posted', posted_at: 2 },
      { platform: 'linkedin', post_url: 'https://li/p', text: 'Hm', status: 'failed', posted_at: null },
    ])
    expect(db().prepare("SELECT platform, status, body, url FROM created_posts WHERE platform = 'linkedin'").all()).toEqual([
      { platform: 'linkedin', status: 'published', body: 'Hello world', url: 'https://www.linkedin.com/feed/update/urn:li:activity:9/' },
    ])
  })
})

describe('users', () => {
  it('emails are unique regardless of case; the first admin takes over earlier records', () => {
    const a = user('admin', 'admin')
    expect(() => insertUser(db(), { id: 'x', email: 'ADMIN@example.com', name: 'X', passwordHash: 'x', role: 'member' })).toThrow(/UNIQUE/)
    db().prepare("INSERT INTO jobs (id, kind, platform, label, status, background, created_at) VALUES ('j', 'comment', 'x', 'l', 'succeeded', 0, 1), ('bg', 'status', 'x', 'l', 'succeeded', 1, 1)").run()
    db().prepare("INSERT INTO comments (id, platform, post_url, text, status, created_at) VALUES ('c', 'x', 'u', 't', 'posted', 1)").run()
    expect(claimUnownedRecords(db(), a.id)).toEqual({ jobs: 1, createdPosts: 0, comments: 1 })
    expect(db().prepare("SELECT user_id FROM jobs WHERE id = 'bg'").get()).toEqual({ user_id: null }) // background checks stay the app's
  })

  it('sessions expire', () => {
    const a = user('admin', 'admin')
    insertSession(db(), { id: 'live', userId: a.id, remember: true, expiresAt: Date.now() + 60_000 })
    insertSession(db(), { id: 'old', userId: a.id, remember: false, expiresAt: Date.now() - 1 })
    expect(findLiveSession(db(), 'live')?.user_id).toBe(a.id)
    expect(findLiveSession(db(), 'old')).toBeUndefined()
    expect(deleteExpiredSessions(db())).toBe(1)
  })
})

describe('projects', () => {
  it('cleans input like the Growth Engine: trims, de-duplicates, drops empties, limits filters', () => {
    const r = cleanProjectInput(input())
    if (!r.ok) throw new Error(r.error)
    expect(r.value.name).toBe('Helpdesk Copilot')
    expect(r.value.requiredKeywordGroups).toEqual([['helpdesk', 'support']])
    expect(r.value.excludeKeywords).toEqual(['hiring'])
    expect(r.value.platforms.reddit.searchQueries).toEqual(['helpdesk software, recommendations'])
    expect(r.value.platforms.reddit.filters).toEqual({ sort: 'relevance', time: 'month', limit: 20 })
    expect(r.value.platforms.x.filters).toEqual({ order: 'top', limit: 20 })
    expect(cleanProjectInput({ ...input(), name: '   ' })).toEqual({ ok: false, error: 'Give the project a name.' })
  })

  it('saves a project only with something to search', () => {
    const ann = user('ann', 'member')
    const base = input()
    const platforms = base.platforms!
    const none = createProject(ann, { ...base, platforms: { ...platforms, reddit: { ...platforms.reddit, searchQueries: [' ', ''] } } })
    expect(none.ok || none.error).toBe('Add at least one search phrase for Reddit, or turn it off under “Where to look”.')
    const off = createProject(ann, { ...base, platforms: { ...platforms, reddit: { ...platforms.reddit, enabled: false }, x: { ...platforms.x, enabled: false } } })
    expect(off.ok || off.error).toMatch(/Add at least one search phrase under/)
    const emptyOn = createProject(ann, { ...base, platforms: { ...platforms, x: { ...platforms.x, enabled: true, searchQueries: [] } } })
    expect(emptyOn.ok || emptyOn.error).toMatch(/for X, or turn it off/)
    expect(createProject(ann, base).ok).toBe(true)
  })

  it('a new project searches the last 7 days on every platform, unless another period was chosen; editing keeps what was saved', () => {
    const ann = user('ann', 'member')
    const created = createProject(ann, input({ platforms: undefined, name: 'Defaults' }))
    expect(created.ok).toBe(false)                                         // nothing to search
    const p = createProject(ann, input())
    if (!p.ok) throw new Error(p.error)
    // reddit chose "month", x only an order, linkedin nothing.
    expect(p.value.platforms.reddit.filters).toMatchObject({ time: 'month' })
    expect(p.value.platforms.x.filters).toMatchObject({ order: 'top', time: 'week' })
    expect(p.value.platforms.linkedin.filters).toEqual({ datePosted: 'past-week' })
    const anyTime = createProject(ann, input({ name: 'Any time', platforms: { ...input().platforms!, linkedin: { ...input().platforms!.linkedin, filters: { datePosted: '' } }, x: { ...input().platforms!.x, filters: { time: 'all' } } } }))
    if (!anyTime.ok) throw new Error(anyTime.error)
    expect([anyTime.value.platforms.linkedin.filters.datePosted, anyTime.value.platforms.x.filters.time]).toEqual(['', 'all'])
    // A project saved before (no X period) is not given one when edited.
    const old = updateProject(ann, p.value.id, { ...p.value, platforms: { ...p.value.platforms, x: { ...p.value.platforms.x, filters: { order: 'latest' } } } })
    if (!old.ok) throw new Error(old.error)
    expect(old.value.platforms.x.filters.time).toBeUndefined()
  })

  it('keeps at most 5 search phrases per platform and 20 posts per phrase', () => {
    const base = input()
    const platforms = base.platforms!
    const many = Array.from({ length: 8 }, (_, i) => `phrase ${i + 1}`)
    const r = cleanProjectInput({ ...base, platforms: { ...platforms, x: { ...platforms.x, searchQueries: many, filters: { limit: 7 } } } })
    if (!r.ok) throw new Error(r.error)
    expect(r.value.platforms.x.searchQueries).toEqual(many.slice(0, 5))
    expect(r.value.platforms.x.filters.limit).toBe(7)
    expect(r.value.platforms.reddit.filters.limit).toBe(20)
  })

  it('owners and administrators only; deleting hides it and moves the current project', () => {
    const admin = user('admin', 'admin')
    const ann = user('ann', 'member')
    const bob = user('bob', 'member')
    const a1 = createProject(ann, input({ name: 'Ann one' }))
    const a2 = createProject(ann, input({ name: 'Ann two' }))
    if (!a1.ok || !a2.ok) throw new Error('create failed')
    expect(currentProjectId(ann)).toBe(a1.value.id) // first project becomes current
    const a0 = createProject(ann, input({ name: 'Aardvark' })) // sorts first by name
    if (!a0.ok) throw new Error(a0.error)
    expect(currentProjectId(ann)).toBe(a1.value.id) // creating another does not change it
    deleteProject(ann, a0.value.id)
    expect(projectFor(bob, a1.value.id)).toBeNull()
    expect(updateProject(bob, a1.value.id, input())).toMatchObject({ ok: false })
    expect(listProjects(bob)).toEqual([])
    expect(listProjects(admin).map((p) => p.name)).toEqual(['Ann one', 'Ann two'])
    expect(deleteProject(ann, a1.value.id)).toEqual({ ok: true, value: undefined })
    expect(listProjects(ann).map((p) => p.name)).toEqual(['Ann two'])
    expect(currentProjectId(ann)).toBe(a2.value.id)
  })

  it('discovery uses the platform phrases, project + platform keywords, project mode', () => {
    const ann = user('ann', 'member')
    const p = createProject(ann, input({ matchingMode: 'high_recall' }))
    if (!p.ok) throw new Error(p.error)
    expect(discoveryConfig(p.value, 'reddit')).toEqual({
      queries: ['helpdesk software, recommendations'],
      keywords: { requiredKeywordGroups: [['helpdesk', 'support'], ['small team']], excludeKeywords: ['hiring', 'meme'], matchingMode: 'high_recall' },
      filters: { sort: 'relevance', time: 'month', limit: 20 },
    })
  })
})

describe('discovered posts', () => {
  const setup = () => {
    const ann = user('ann', 'member')
    const p = createProject(ann, input())
    if (!p.ok) throw new Error(p.error)
    return { ann, projectId: p.value.id }
  }

  it('adds new posts, refreshes known ones, and spots the same text under another link', () => {
    const { ann, projectId } = setup()
    const first = upsertPosts(db(), { projectId, userId: ann.id, platform: 'linkedin', fetchedAt: 1000, posts: [post('li:1', { relativeTime: '16h', postedAt: 500, postedAtApprox: true }), post('li:2')] })
    expect([first.added.length, first.updated.length, first.duplicates]).toEqual([2, 0, 0])
    const again = upsertPosts(db(), { projectId, userId: ann.id, platform: 'linkedin', fetchedAt: 2000, posts: [
      post('li:1', { postedAt: 700, postedAtApprox: false, counts: { likes: 9, comments: null, shares: null, views: null } }),
      post('li:3', {}, { contentHash: 'hash-li:2' }), // same text as li:2, other link
    ] })
    expect([again.added.length, again.updated.length, again.duplicates]).toEqual([0, 1, 1])
    const one = getPost(db(), first.idByExternal.get('li:1')!)!
    expect(one).toMatchObject({ fetchedAt: 2000, firstSeenAt: 1000, postedAt: 700, postedAtApprox: false, counts: { likes: 9, comments: null } })
    // Unknown counts later never wipe known ones.
    upsertPosts(db(), { projectId, userId: ann.id, platform: 'linkedin', fetchedAt: 3000, posts: [post('li:1')] })
    expect(getPost(db(), one.id)!.counts.likes).toBe(9)
  })

  it('queries with filters, full-text search, sorting, paging and tallies', () => {
    const { ann, projectId } = setup()
    upsertPosts(db(), { projectId, userId: ann.id, platform: 'reddit', fetchedAt: 100, posts: [
      post('t3_a', { title: 'Best helpdesk for startups', body: 'We are five people', counts: { likes: 50, comments: 10, shares: null, views: null } }),
      post('t3_b', { title: 'Ticket routing', body: 'Zendesk vs Freshdesk', counts: { likes: 1, comments: 0, shares: null, views: null } }),
    ] })
    upsertPosts(db(), { projectId, userId: ann.id, platform: 'x', fetchedAt: 200, posts: [post('x:1', { body: 'helpdesk backlog is huge' })] })
    const all = queryPosts(db(), { projectId, status: 'all', pageSize: 5 })
    expect(all.total).toBe(3)
    expect(all.items[0].platform).toBe('x') // newest found first
    expect(all.byPlatform).toEqual({ linkedin: 0, reddit: 2, x: 1 })
    expect(queryPosts(db(), { projectId, sort: 'engagement' }).items[0].title).toBe('Best helpdesk for startups')
    expect(queryPosts(db(), { projectId, search: 'freshd' }).items.map((p) => p.title)).toEqual(['Ticket routing']) // word prefix
    expect(queryPosts(db(), { projectId, search: 'helpdesk', platforms: ['reddit'] }).total).toBe(1)
    expect(queryPosts(db(), { projectId, from: 150 }).total).toBe(1)
    const paged = queryPosts(db(), { projectId, pageSize: 5, page: 2 })
    expect([paged.items.length, paged.page, paged.total]).toEqual([0, 2, 3])
    setPostStatus(db(), all.items[0].id, 'dismissed')
    const fresh = queryPosts(db(), { projectId, status: 'new' })
    expect([fresh.total, fresh.byStatus]).toEqual([2, { new: 2, commented: 0, dismissed: 1 }])
  })

  it('comments are recorded once per job and shown with their post; Reddit counts by ID', () => {
    const { ann, projectId } = setup()
    const r = upsertPosts(db(), { projectId, userId: ann.id, platform: 'reddit', fetchedAt: 1, posts: [post('t3_z')] })
    const id = r.added[0]
    const c = { userId: ann.id, projectId, postId: id, platform: 'reddit' as const, postUrl: 'u', text: 'Try a shared inbox.', status: 'posted' as const, jobId: 'job-1', at: 5 }
    expect(insertComment(db(), c)).toBe(true)
    expect(insertComment(db(), c)).toBe(false) // same job again
    expect(getPost(db(), id)!.myComments).toMatchObject([{ text: 'Try a shared inbox.', status: 'posted', at: 5 }])
    applyRedditCounts(db(), id, { score: 42, comments: 7, createdUtc: 1_700_000_000 })
    expect(getPost(db(), id)).toMatchObject({ counts: { likes: 42, comments: 7 }, postedAt: 1_700_000_000_000, postedAtApprox: false })
  })
})
