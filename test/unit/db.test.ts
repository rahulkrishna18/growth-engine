// Database layer: migrations, backups, legacy JSON import, repositories.
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { Job, RedditPost } from '@shared/types'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import { openDatabase } from '../../src/main/db/database'
import { LATEST_VERSION, runMigrations } from '../../src/main/db/migrations'
import { loadAccounts, saveAccount } from '../../src/main/db/repos/accounts'
import { markInterruptedJobs, recentJobs, upsertJob } from '../../src/main/db/repos/jobs'
import { markOpenDraftsUnconfirmed, recentRedditPosts, upsertRedditPost } from '../../src/main/db/repos/reddit-posts'
import { getSetting, setSetting } from '../../src/main/db/repos/settings'
import { SQL_001_CORE } from '../../src/main/db/schema'

const tempDir = (): string => mkdtempSync(join(tmpdir(), 'jsd-unit-'))
const job = (over: Partial<Job> = {}): Job => ({
  id: 'j1', kind: 'discover', platform: 'linkedin', label: 'Search · LinkedIn', args: { queries: ['a'] },
  status: 'succeeded', background: false, createdAt: 1_000, startedAt: 1_100, finishedAt: 1_900, result: { posts: [{ url: 'https://x' }] }, ...over,
})
const post = (over: Partial<RedditPost> = {}): RedditPost => ({
  id: 'r1', subreddit: 'test', title: 'Title', text: 'Body', flair: '', status: 'live', createdAt: 5_000, openedAt: 5_000, checks: 2,
  thingId: 't3_abc', url: 'https://www.reddit.com/r/test/comments/abc', author: 'me', checkedAt: 6_000, note: 'Live.', prefilled: true, ...over,
})

afterEach(() => closeDatabase())

describe('migrations', () => {
  it('creates the schema on a fresh database, with WAL and foreign keys', async () => {
    const dir = tempDir()
    const r = await initDatabase(dir)
    expect(r).toMatchObject({ from: 0, to: LATEST_VERSION, backup: undefined })
    expect(r.applied).toHaveLength(LATEST_VERSION)
    const tables = (db().prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]).map((t) => t.name)
    expect(tables).toEqual(expect.arrayContaining(['settings', 'social_accounts', 'jobs', 'created_posts']))
    expect(db().pragma('journal_mode', { simple: true })).toBe('wal')
    expect(db().pragma('foreign_keys', { simple: true })).toBe(1)
    expect(r.notes).toEqual([]) // nothing to import
  })

  it('does nothing when already up to date, and keeps data across restarts', async () => {
    const dir = tempDir()
    await initDatabase(dir)
    upsertJob(db(), job())
    closeDatabase()
    const again = await initDatabase(dir)
    expect(again.applied).toEqual([])
    expect(recentJobs(db(), 10).map((j) => j.id)).toEqual(['j1'])
  })

  it('refuses data written by a newer app version', () => {
    const d = openDatabase(join(tempDir(), 'app.db'))
    d.pragma(`user_version = ${LATEST_VERSION + 1}`)
    expect(() => runMigrations(d, { dataDir: tempDir() })).toThrow(/newer version/)
    d.close()
  })

  it('backs up an existing database before upgrading it', async () => {
    const dir = tempDir()
    const d = openDatabase(join(dir, 'app.db'))
    d.exec(SQL_001_CORE)
    d.pragma('user_version = 1')
    d.close()
    const r = await initDatabase(dir)
    expect(r.from).toBe(1)
    expect(r.backup && existsSync(r.backup)).toBe(true)
    expect(readdirSync(join(dir, 'backups'))).toHaveLength(1)
  })
})

describe('legacy JSON import', () => {
  it('imports valid records, skips invalid ones, then renames the files', async () => {
    const dir = tempDir()
    const legacyJobs = [
      job({ id: 'a', createdAt: 1 }),
      job({ id: 'b', kind: 'comment', platform: 'x', createdAt: 2, status: 'failed', result: undefined, error: { message: 'Nope', code: 'NOT_LOGGED_IN', submissionPhase: 'submit_clicked' } }),
      { id: 'bad', platform: 'myspace' }, // invalid: skipped
    ]
    writeFileSync(join(dir, 'jobs.json'), JSON.stringify(legacyJobs))
    writeFileSync(join(dir, 'reddit-posts.json'), JSON.stringify([post(), { id: 'nope' }]))
    writeFileSync(join(dir, 'accounts.json'), JSON.stringify({ linkedin: { platform: 'linkedin', state: 'connected', checkedAt: 7, signingIn: false }, reddit: { state: 'disconnected' }, myspace: { state: 'x' } }))
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'dark' }))

    const r = await initDatabase(dir)
    expect(r.notes[0]).toMatch(/Imported from JSON: 2 jobs, 1 Reddit posts, 2 account states, 1 settings/)
    expect(r.notes[0]).toMatch(/"jobs":1,"redditPosts":1,"accounts":1/)

    const jobs = recentJobs(db(), 10)
    expect(jobs.map((j) => j.id)).toEqual(['b', 'a']) // newest first
    expect(jobs[0].error).toEqual({ message: 'Nope', code: 'NOT_LOGGED_IN', submissionPhase: 'submit_clicked' })
    expect(jobs[1]).toEqual(job({ id: 'a', createdAt: 1 }))
    expect(recentRedditPosts(db(), 10)).toEqual([post()])
    expect(loadAccounts(db())).toEqual({ linkedin: { state: 'connected', checkedAt: 7, detail: undefined }, reddit: { state: 'disconnected', checkedAt: undefined, detail: undefined } })
    expect(getSetting(db(), 'theme', 'system')).toBe('dark')

    const files = readdirSync(dir).sort()
    expect(files).toEqual(expect.arrayContaining(['jobs.imported.json', 'reddit-posts.imported.json', 'accounts.imported.json', 'settings.imported.json']))
    expect(files).not.toContain('jobs.json')
  })

  it('leaves an unreadable file in place and still imports the others', async () => {
    const dir = tempDir()
    writeFileSync(join(dir, 'jobs.json'), '{ not json')
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ theme: 'light' }))
    const r = await initDatabase(dir)
    expect(r.notes.join('\n')).toMatch(/Not imported \(file left in place\): jobs\.json/)
    expect(existsSync(join(dir, 'jobs.json'))).toBe(true)
    expect(existsSync(join(dir, 'settings.imported.json'))).toBe(true)
    expect(getSetting(db(), 'theme', 'system')).toBe('light')
  })
})

describe('repositories', () => {
  it('jobs: upsert updates in place; interrupted jobs are reported, not rerun', async () => {
    await initDatabase(tempDir())
    upsertJob(db(), job({ id: 'q', status: 'queued', createdAt: 10, startedAt: undefined, finishedAt: undefined, result: undefined }))
    upsertJob(db(), job({ id: 'r', status: 'running', createdAt: 11, finishedAt: undefined, result: undefined }))
    upsertJob(db(), job({ id: 'r', status: 'running', createdAt: 11, label: 'renamed', finishedAt: undefined, result: undefined }))
    expect(recentJobs(db(), 10)).toHaveLength(2)
    expect(markInterruptedJobs(db(), 99)).toBe(2)
    const [r, q] = recentJobs(db(), 10)
    expect(r).toMatchObject({ id: 'r', label: 'renamed', status: 'failed', finishedAt: 99, error: { code: 'APP_CLOSED', message: expect.stringMatching(/while this job was running/) } })
    expect(q).toMatchObject({ id: 'q', status: 'failed', error: { code: 'APP_CLOSED', message: 'The app closed before this job ran.' } })
  })

  it('reddit posts: round trip, and open drafts become unconfirmed on restart', async () => {
    await initDatabase(tempDir())
    upsertRedditPost(db(), post({ id: 'open', status: 'draft_open', thingId: undefined, url: undefined, author: undefined, checkedAt: undefined, note: undefined, prefilled: false, checks: 0 }))
    expect(recentRedditPosts(db(), 5)[0]).toEqual(post({ id: 'open', status: 'draft_open', thingId: undefined, url: undefined, author: undefined, checkedAt: undefined, note: undefined, prefilled: false, checks: 0 }))
    expect(markOpenDraftsUnconfirmed(db(), 'closed', 1)).toBe(1)
    expect(recentRedditPosts(db(), 5)[0]).toMatchObject({ status: 'unconfirmed', note: 'closed' })
  })

  it('accounts and settings', async () => {
    await initDatabase(tempDir())
    saveAccount(db(), 'x', { state: 'blocked', checkedAt: 3, detail: 'X rejected the app' })
    saveAccount(db(), 'x', { state: 'connected', checkedAt: 4 })
    expect(loadAccounts(db())).toEqual({ x: { state: 'connected', checkedAt: 4, detail: undefined } })
    expect(getSetting(db(), 'missing', 'fallback')).toBe('fallback')
    setSetting(db(), 'theme', 'dark')
    expect(getSetting(db(), 'theme', 'system')).toBe('dark')
  })
})
