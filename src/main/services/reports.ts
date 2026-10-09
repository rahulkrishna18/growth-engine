// Reports and the dashboard. Who sees what is decided here: members see their
// own actions only; administrators see everyone's, or one person's. Counts are
// always complete; the list of actions stops at ROW_LIMIT.
import { PLATFORMS, PLATFORM_LABEL, type DashboardData, type Platform, type PublicUser, type Report, type ReportCounts, type ReportGroup, type ReportQuery, type ReportRow, type Result } from '@shared/types'
import { dayKey, emptyCounts, longDay, startOfDay } from '@shared/report-labels'
import type { DB } from '../db/database'
import { aiEvents, foundEvents, projectRow, reportRows, waitingPosts, type Event } from '../db/repos/reports'
import { findUserById } from '../db/repos/users'
import { listProjects } from './projects'

export const ROW_LIMIT = 5000
const DAY = 86_400_000
const MAX_RANGE = 3 * 366 * DAY

interface Scope { from: number; to: number; projectId: string | null; projectName: string; platforms: Platform[]; userId: string | null; userName: string }

// Checks the query against what this person may see.
export function reportScope(db: DB, viewer: PublicUser, q: Partial<ReportQuery>): Result<Scope> {
  const from = Number(q?.from)
  const to = Number(q?.to)
  if (!Number.isFinite(from) || !Number.isFinite(to) || from >= to) return { ok: false, error: 'Choose a start date before the end date.' }
  if (to - from > MAX_RANGE) return { ok: false, error: 'Choose a range of three years or less.' }
  let projectId: string | null = null
  let projectName = 'All projects'
  if (q.projectId) {
    const p = projectRow(db, String(q.projectId))
    if (!p || (viewer.role !== 'admin' && p.user_id !== viewer.id)) return { ok: false, error: 'That project does not exist or is not yours.' }
    projectId = p.id
    projectName = `${p.name}${p.deleted_at ? ' (deleted)' : ''}`
  }
  const platforms = Array.isArray(q.platforms) ? PLATFORMS.filter((p) => q.platforms!.includes(p)) : []
  let userId: string | null = viewer.role === 'admin' ? null : viewer.id
  let userName = viewer.role === 'admin' ? 'everyone' : viewer.name
  if (viewer.role === 'admin' && q.userId) {
    const u = findUserById(db, String(q.userId))
    if (!u) return { ok: false, error: 'That person does not exist.' }
    userId = u.id
    userName = u.name
  }
  return { ok: true, value: { from, to, projectId, projectName, platforms, userId, userName } }
}

const inScope = (s: Scope) => (e: { platform: Platform; projectId: string | null; userId: string | null }): boolean =>
  (!s.userId || e.userId === s.userId) && (!s.projectId || e.projectId === s.projectId) && (!s.platforms.length || s.platforms.includes(e.platform))

// Adds one action to a tally.
export function count(c: ReportCounts, r: ReportRow): void {
  if (r.action === 'comment') {
    if (r.ok) c.comments += 1; else c.commentsFailed += 1
  } else if (r.action === 'post') {
    if (r.status === 'failed') c.postsFailed += 1
    else if (r.status === 'removed') c.postsRemoved += 1
    else if (r.status === 'unconfirmed') c.postsUnconfirmed += 1
    else c.posts += 1
  } else if (!r.ok) c.postsFailed += 1
  else if (r.action === 'post_edited') c.edits += 1
  else c.deletes += 1
  if (r.edited !== null && r.status !== 'failed') { c.fromAi += 1; if (r.edited) c.aiEdited += 1 }
}

interface Data { rows: ReportRow[]; found: Event[]; ai: Event[] }
function collect(db: DB, s: Scope): Data {
  const keep = inScope(s)
  return { rows: reportRows(db, s.from, s.to).filter(keep), found: foundEvents(db, s.from, s.to).filter(keep), ai: aiEvents(db, s.from, s.to).filter(keep) }
}

// Tallies by a key (platform, project, person, day); `seed` lists groups that
// show even when empty, in that order.
function groupBy(data: Data, key: (e: { platform: Platform; projectId: string | null; userId: string | null; at: number }) => string, label: (k: string, row?: ReportRow) => string, seed: readonly string[] = []): ReportGroup[] {
  const groups = new Map<string, ReportGroup>()
  const get = (k: string, row?: ReportRow): ReportGroup => {
    let g = groups.get(k)
    if (!g) { g = { key: k, label: label(k, row), counts: emptyCounts() }; groups.set(k, g) }
    return g
  }
  for (const k of seed) get(k)
  for (const r of data.rows) count(get(key(r), r).counts, r)
  for (const e of data.found) get(key(e)).counts.found += 1
  for (const e of data.ai) get(key(e)).counts.aiRequests += 1
  return [...groups.values()]
}
const total = (groups: ReportGroup[]): ReportCounts => {
  const t = emptyCounts()
  for (const g of groups) for (const k of Object.keys(t) as (keyof ReportCounts)[]) t[k] += g.counts[k]
  return t
}
const activity = (c: ReportCounts): number => c.comments + c.posts + c.edits + c.deletes + c.commentsFailed + c.postsFailed + c.postsRemoved + c.postsUnconfirmed + c.found + c.aiRequests

function projectNames(db: DB): (k: string, row?: ReportRow) => string {
  return (k, row) => {
    if (k === 'none') return 'No project'
    if (row) return row.projectName
    const p = projectRow(db, k)
    return p ? `${p.name}${p.deleted_at ? ' (deleted)' : ''}` : 'No project'
  }
}
function userNames(db: DB): (k: string, row?: ReportRow) => string {
  return (k, row) => row?.userName || (k !== 'none' && findUserById(db, k)?.name) || 'Unknown person'
}
// Every day of the range, oldest first.
function daysOf(from: number, to: number): string[] {
  const out: string[] = []
  for (let t = startOfDay(from); t < to && out.length < 1200; t = startOfDay(t, 1)) out.push(dayKey(t))
  return out
}

// limit: how many actions to list (the counts always cover all of them).
export function buildReport(db: DB, viewer: PublicUser, q: Partial<ReportQuery>, limit = ROW_LIMIT, now = Date.now()): Result<Report> {
  const scoped = reportScope(db, viewer, q)
  if (!scoped.ok) return scoped
  const s = scoped.value
  const data = collect(db, s)
  const byPlatform = groupBy(data, (e) => e.platform, (k) => PLATFORM_LABEL[k as Platform], s.platforms.length ? s.platforms : PLATFORMS)
  const byProject = groupBy(data, (e) => e.projectId || 'none', projectNames(db)).sort((a, b) => activity(b.counts) - activity(a.counts) || a.label.localeCompare(b.label))
  const byUser = groupBy(data, (e) => e.userId || 'none', userNames(db)).sort((a, b) => activity(b.counts) - activity(a.counts) || a.label.localeCompare(b.label))
  const byDay = groupBy(data, (e) => dayKey(e.at), (k) => longDay(new Date(`${k}T12:00:00`).getTime()), daysOf(s.from, s.to))
    .filter((g) => activity(g.counts) > 0).sort((a, b) => a.key.localeCompare(b.key))
  const platformText = s.platforms.length ? s.platforms.map((p) => PLATFORM_LABEL[p]).join(', ') : 'all platforms'
  return {
    ok: true,
    value: {
      query: { from: s.from, to: s.to, ...(s.projectId ? { projectId: s.projectId } : {}), ...(s.platforms.length ? { platforms: s.platforms } : {}), ...(s.userId && viewer.role === 'admin' ? { userId: s.userId } : {}) },
      generatedAt: now, generatedBy: viewer.name, scope: `${s.projectName} · ${platformText} · ${s.userName}`,
      totals: total(byPlatform), byPlatform, byProject, byUser, byDay,
      rows: data.rows.slice(0, limit), truncated: data.rows.length > limit,
    },
  }
}

// The dashboard: the last 30 days (today included) of one project or all.
export function buildDashboard(db: DB, viewer: PublicUser, projectId: string | null, now = Date.now()): Result<DashboardData> {
  const from = startOfDay(now, -29)
  const scoped = reportScope(db, viewer, { from, to: now + 1, ...(projectId ? { projectId } : {}) })
  if (!scoped.ok) return scoped
  const data = collect(db, scoped.value)
  const since = (a: number, b: number): Data => ({ rows: data.rows.filter((r) => r.at >= a && r.at < b), found: data.found.filter((e) => e.at >= a && e.at < b), ai: data.ai.filter((e) => e.at >= a && e.at < b) })
  const sum = (d: Data): ReportCounts => total(groupBy(d, () => 'all', () => 'all'))
  const week = startOfDay(now, -6)
  const visible = listProjects(viewer).filter((p) => !projectId || p.id === projectId).map((p) => p.id)
  return {
    ok: true,
    value: {
      generatedAt: now, projectId: projectId || null,
      last7: sum(since(week, now + 1)), last30: sum(data), previous7: sum(since(startOfDay(now, -13), week)),
      days: groupBy(data, (e) => dayKey(e.at), (k) => longDay(new Date(`${k}T12:00:00`).getTime()), daysOf(from, now + 1)).sort((a, b) => a.key.localeCompare(b.key)),
      byPlatform: groupBy(data, (e) => e.platform, (k) => PLATFORM_LABEL[k as Platform], PLATFORMS),
      byProject: groupBy(data, (e) => e.projectId || 'none', projectNames(db)).sort((a, b) => activity(b.counts) - activity(a.counts)),
      recent: data.rows.slice(0, 8),
      waiting: waitingPosts(db, visible),
    },
  }
}
