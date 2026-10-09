// One-time import of the JSON files the app used before SQLite
// (<userData>/data/*.json). Runs inside migration 2's transaction; the caller
// renames the files to *.imported.json only after that transaction commits,
// so a failed import leaves the files untouched and is retried next start.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PLATFORMS, THEMES, type Job, type Platform, type RedditPost } from '@shared/types'
import { stmt, toJson, type DB } from './database'

// This import is part of migration 2, so it writes with its own SQL for the
// schema as it was then (version 1 tables). It must not use the repositories:
// they follow the latest schema, which has columns this migration predates.
function insertJob(db: DB, j: Job): void {
  stmt(db, `INSERT OR IGNORE INTO jobs (id, kind, platform, label, args, status, background, created_at, started_at, finished_at, result, error_message, error_code, submission_phase)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    j.id, j.kind, j.platform, j.label, toJson(j.args || {}) ?? '{}', j.status, j.background ? 1 : 0, j.createdAt,
    j.startedAt ?? null, j.finishedAt ?? null, j.result === undefined ? null : toJson(j.result),
    j.error?.message ?? null, j.error?.code ?? null, j.error?.submissionPhase ?? null)
}
function insertRedditPost(db: DB, p: RedditPost, now: number): void {
  stmt(db, `INSERT OR IGNORE INTO created_posts (id, platform, status, subreddit, title, body, flair, external_ref, url, author, removed_by, note, prefilled, checks, created_at, opened_at, checked_at, updated_at)
    VALUES (?, 'reddit', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    p.id, p.status, p.subreddit, p.title || '', p.text || '', p.flair || null, p.thingId ?? null, p.url ?? null, p.author ?? null,
    p.removedBy ?? null, p.note ?? null, p.prefilled === undefined ? null : p.prefilled ? 1 : 0, p.checks || 0,
    p.createdAt, p.openedAt ?? null, p.checkedAt ?? null, now)
}
function insertAccount(db: DB, platform: Platform, state: string, checkedAt: number | undefined, detail: string | undefined, now: number): void {
  stmt(db, 'INSERT OR REPLACE INTO social_accounts (platform, state, checked_at, detail, updated_at) VALUES (?, ?, ?, ?, ?)')
    .run(platform, state, checkedAt ?? null, detail ?? null, now)
}
function insertSetting(db: DB, key: string, value: unknown, now: number): void {
  stmt(db, 'INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)').run(key, JSON.stringify(value), now)
}

export const LEGACY_FILES = ['jobs.json', 'reddit-posts.json', 'accounts.json', 'settings.json'] as const

export interface LegacyImportResult {
  imported: { jobs: number; redditPosts: number; accounts: number; settings: number }
  skipped: { jobs: number; redditPosts: number; accounts: number; settings: number }
  files: string[]      // fully read: rename these after commit
  problems: string[]   // files that could not be read (left in place)
}

const JOB_STATUSES = new Set(['queued', 'running', 'succeeded', 'failed', 'cancelled'])
const POST_STATUSES = new Set(['draft_open', 'submitted', 'live', 'removed', 'unconfirmed', 'cancelled'])
const isPlatform = (p: unknown): p is Platform => PLATFORMS.includes(p as Platform)
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function validJob(v: unknown): v is Job {
  return isObj(v) && typeof v.id === 'string' && !!v.id && typeof v.kind === 'string' && isPlatform(v.platform)
    && JOB_STATUSES.has(v.status as string) && num(v.createdAt)
}
function validRedditPost(v: unknown): v is RedditPost {
  return isObj(v) && typeof v.id === 'string' && !!v.id && typeof v.title === 'string'
    && POST_STATUSES.has(v.status as string) && num(v.createdAt)
}

export function importLegacyJson(db: DB, dataDir: string, now = Date.now()): LegacyImportResult {
  const result: LegacyImportResult = {
    imported: { jobs: 0, redditPosts: 0, accounts: 0, settings: 0 },
    skipped: { jobs: 0, redditPosts: 0, accounts: 0, settings: 0 },
    files: [], problems: [],
  }
  const read = (name: string): unknown => {
    const file = join(dataDir, name)
    if (!existsSync(file)) return undefined
    try {
      const value = JSON.parse(readFileSync(file, 'utf8')) as unknown
      result.files.push(name)
      return value
    } catch (e) {
      result.problems.push(`${name}: ${(e as Error).message}`)
      return undefined
    }
  }

  const jobs = read('jobs.json')
  if (Array.isArray(jobs)) {
    for (const j of jobs) {
      if (!validJob(j)) { result.skipped.jobs += 1; continue }
      insertJob(db, { ...j, label: typeof j.label === 'string' && j.label ? j.label : j.kind, args: isObj(j.args) ? j.args : {}, background: !!j.background })
      result.imported.jobs += 1
    }
  } else if (jobs !== undefined) result.problems.push('jobs.json: not a list')

  const posts = read('reddit-posts.json')
  if (Array.isArray(posts)) {
    for (const p of posts) {
      if (!validRedditPost(p)) { result.skipped.redditPosts += 1; continue }
      insertRedditPost(db, { ...p, subreddit: String(p.subreddit || ''), text: String(p.text || ''), flair: String(p.flair || ''), checks: num(p.checks) ? p.checks : 0, openedAt: num(p.openedAt) ? p.openedAt : p.createdAt }, now)
      result.imported.redditPosts += 1
    }
  } else if (posts !== undefined) result.problems.push('reddit-posts.json: not a list')

  const accounts = read('accounts.json')
  if (isObj(accounts)) {
    for (const [platform, a] of Object.entries(accounts)) {
      if (!isPlatform(platform) || !isObj(a) || typeof a.state !== 'string') { result.skipped.accounts += 1; continue }
      insertAccount(db, platform, a.state, num(a.checkedAt) ? a.checkedAt : undefined, typeof a.detail === 'string' ? a.detail : undefined, now)
      result.imported.accounts += 1
    }
  } else if (accounts !== undefined) result.problems.push('accounts.json: not an object')

  const settings = read('settings.json')
  if (isObj(settings)) {
    if (THEMES.includes(settings.theme as never)) { insertSetting(db, 'theme', settings.theme, now); result.imported.settings += 1 } else if ('theme' in settings) result.skipped.settings += 1
  } else if (settings !== undefined) result.problems.push('settings.json: not an object')

  // A file whose content was the wrong shape stays where it is, like an unreadable one.
  result.files = result.files.filter((f) => !result.problems.some((p) => p.startsWith(`${f}:`)))
  return result
}
