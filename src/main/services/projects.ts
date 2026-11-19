// Projects: what to look for on each platform, and (from Phase 4) what the AI
// may say about it. Owners see their own projects; administrators see all.
// Input cleaning follows the Growth Engine's server/social/config.js.
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { MAX_POSTS_PER_PHRASE, MAX_SEARCH_PHRASES, NEW_PROJECT_FILTERS, PLATFORMS, type MatchingMode, type Platform, type PlatformFilters, type Project, type ProjectInput, type ProjectPlatform, type PublicUser, type Result } from '@shared/types'
import { searchSetupError } from '@shared/project-rules'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import { emptyPlatform, getProjectRow, insertProject, listProjectRows, softDeleteProject, toProject, updateProject as updateRow, type ProjectRow } from '../db/repos/projects'
import { getSetting, setSetting } from '../db/repos/settings'

export const projectEvents = new EventEmitter() // 'changed' (userId of the change)

// ---- cleaning (as the Growth Engine's config.js) ----
const MAX_ITEMS = 100
const MAX_ITEM_LENGTH = 240
const MAX_GROUPS = 20
const MAX_GROUP_OPTIONS = 30
export function cleanStrings(value: unknown, max = MAX_ITEMS): string[] {
  const list = Array.isArray(value) ? value : typeof value === 'string' ? value.split(/[\n,]/) : []
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of list) {
    const s = String(item ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_ITEM_LENGTH)
    if (!s || seen.has(s.toLowerCase())) continue
    seen.add(s.toLowerCase()); out.push(s)
    if (out.length >= max) break
  }
  return out
}
export function cleanGroups(value: unknown): string[][] {
  const groups = Array.isArray(value) ? value : []
  return groups.map((g) => cleanStrings(g, MAX_GROUP_OPTIONS)).filter((g) => g.length).slice(0, MAX_GROUPS)
}
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback?: T): T | undefined => (allowed.includes(v as T) ? (v as T) : fallback)
const limitOf = (v: unknown): number | undefined => { const n = Math.round(Number(v)); return Number.isFinite(n) && n > 0 ? Math.min(MAX_POSTS_PER_PHRASE, n) : undefined }

export function cleanFilters(platform: Platform, f: PlatformFilters = {}): PlatformFilters {
  if (platform === 'reddit') return strip({ sort: pick(f.sort, ['relevance', 'new', 'hot', 'top', 'comments'] as const, 'relevance'), time: pick(f.time, ['hour', 'day', 'week', 'month', 'year', 'all'] as const, 'week'), limit: limitOf(f.limit) ?? MAX_POSTS_PER_PHRASE })
  if (platform === 'linkedin') return strip({ datePosted: pick(f.datePosted, ['', 'past-24h', 'past-week', 'past-month'] as const, '') })
  return strip({ order: pick(f.order, ['latest', 'top'] as const, 'latest'), time: pick(f.time, ['day', 'week', 'month', 'all'] as const), limit: limitOf(f.limit) ?? MAX_POSTS_PER_PHRASE })
}
// A new project: the last 7 days on every platform, unless a period was chosen.
const withNewDefaults = (input: Partial<ProjectInput>): Partial<ProjectInput> => ({
  ...input,
  platforms: Object.fromEntries(PLATFORMS.map((p) => {
    const given = (input.platforms && input.platforms[p]) || emptyPlatform(p)
    return [p, { ...given, filters: { ...NEW_PROJECT_FILTERS[p], ...stripEmpty(given.filters) } }]
  })) as ProjectInput['platforms'],
})
const stripEmpty = (f: PlatformFilters | undefined): PlatformFilters => Object.fromEntries(Object.entries(f || {}).filter(([, v]) => v !== undefined && v !== null)) as PlatformFilters
const strip = (o: PlatformFilters): PlatformFilters => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as PlatformFilters

export function cleanProjectInput(input: Partial<ProjectInput>): Result<ProjectInput> {
  const name = String(input.name ?? '').replace(/\s+/g, ' ').trim()
  if (!name) return { ok: false, error: 'Give the project a name.' }
  if (name.length > 120) return { ok: false, error: 'Keep the project name under 120 characters.' }
  const text = (v: unknown, max: number): string => String(v ?? '').trim().slice(0, max)
  const platforms = {} as Record<Platform, ProjectPlatform>
  for (const platform of PLATFORMS) {
    const p = (input.platforms && input.platforms[platform]) || emptyPlatform(platform)
    platforms[platform] = {
      platform, enabled: !!p.enabled, searchQueries: cleanStrings(p.searchQueries, MAX_SEARCH_PHRASES),
      requiredKeywordGroups: cleanGroups(p.requiredKeywordGroups), excludeKeywords: cleanStrings(p.excludeKeywords), filters: cleanFilters(platform, p.filters),
    }
  }
  return {
    ok: true,
    value: {
      name, description: text(input.description, 2000), context: text(input.context, 8000), brandRules: text(input.brandRules, 4000),
      matchingMode: pick(input.matchingMode, ['strict', 'high_recall', 'ai'] as const, 'strict') as MatchingMode,
      requiredKeywordGroups: cleanGroups(input.requiredKeywordGroups), excludeKeywords: cleanStrings(input.excludeKeywords),
      autoGenerate: !!input.autoGenerate, webSearch: input.webSearch !== false, platforms,
    },
  }
}

// What discovery uses for one platform: its search phrases; the project's
// keyword groups and exclusions plus the platform's own; the project's mode.
export function discoveryConfig(project: Project, platform: Platform): { queries: string[]; keywords: { requiredKeywordGroups: string[][]; excludeKeywords: string[]; matchingMode: MatchingMode }; filters: PlatformFilters } {
  const p = project.platforms[platform]
  return {
    queries: p.searchQueries.slice(0, MAX_SEARCH_PHRASES), // projects saved before the limit may have more
    keywords: {
      requiredKeywordGroups: [...project.requiredKeywordGroups, ...p.requiredKeywordGroups],
      excludeKeywords: cleanStrings([...project.excludeKeywords, ...p.excludeKeywords]),
      matchingMode: project.matchingMode,
    },
    filters: cleanFilters(platform, p.filters),
  }
}

// ---- access ----
const canSee = (user: PublicUser, row: ProjectRow): boolean => user.role === 'admin' || row.user_id === user.id
export function projectFor(user: PublicUser, id: string): Project | null {
  const row = id ? getProjectRow(db(), id) : undefined
  return row && canSee(user, row) ? toProject(db(), row) : null
}
export function listProjects(user: PublicUser): Project[] {
  return listProjectRows(db(), user.role === 'admin' ? undefined : user.id).map((r) => toProject(db(), r))
}

// ---- changes ----
export function createProject(user: PublicUser, input: Partial<ProjectInput>): Result<Project> {
  const clean = cleanProjectInput(withNewDefaults(input))
  if (!clean.ok) return clean
  const missing = searchSetupError(clean.value.platforms)
  if (missing) return { ok: false, error: missing, code: 'NO_SEARCH_PHRASES' }
  const id = randomUUID()
  insertProject(db(), id, user.id, clean.value)
  logActivity(db(), { userId: user.id, userName: user.name, projectId: id, action: 'project_created', entityType: 'project', entityId: id, detail: clean.value.name })
  // A new project becomes current only if none is chosen yet (the editor
  // switches to it itself); the choice is saved, never inferred.
  const saved = getSetting<string | null>(db(), `currentProject:${user.id}`, null)
  if (!saved || !projectFor(user, saved)) setCurrentProject(user, id)
  projectEvents.emit('changed', user.id)
  return { ok: true, value: projectFor(user, id)! }
}

export function updateProject(user: PublicUser, id: string, input: Partial<ProjectInput>): Result<Project> {
  if (!projectFor(user, id)) return { ok: false, error: 'That project does not exist or is not yours.' }
  const clean = cleanProjectInput(input)
  if (!clean.ok) return clean
  const missing = searchSetupError(clean.value.platforms)
  if (missing) return { ok: false, error: missing, code: 'NO_SEARCH_PHRASES' }
  updateRow(db(), id, clean.value)
  logActivity(db(), { userId: user.id, userName: user.name, projectId: id, action: 'project_updated', entityType: 'project', entityId: id, detail: clean.value.name })
  projectEvents.emit('changed', user.id)
  return { ok: true, value: projectFor(user, id)! }
}

// Hidden, not erased: its posts, comments and reports keep their project.
export function deleteProject(user: PublicUser, id: string): Result {
  const project = projectFor(user, id)
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  softDeleteProject(db(), id)
  logActivity(db(), { userId: user.id, userName: user.name, projectId: id, action: 'project_deleted', entityType: 'project', entityId: id, detail: project.name })
  if (getSetting<string | null>(db(), `currentProject:${user.id}`, null) === id) setSetting(db(), `currentProject:${user.id}`, null)
  projectEvents.emit('changed', user.id)
  return { ok: true, value: undefined }
}

// The project the person last worked in (or their first one).
export function currentProjectId(user: PublicUser): string | null {
  const saved = getSetting<string | null>(db(), `currentProject:${user.id}`, null)
  if (saved && projectFor(user, saved)) return saved
  const first = listProjectRows(db(), user.id)[0] || (user.role === 'admin' ? listProjectRows(db())[0] : undefined)
  return first ? first.id : null
}
export function setCurrentProject(user: PublicUser, id: string | null): Result {
  if (id && !projectFor(user, id)) return { ok: false, error: 'That project does not exist or is not yours.' }
  setSetting(db(), `currentProject:${user.id}`, id)
  return { ok: true, value: undefined }
}
