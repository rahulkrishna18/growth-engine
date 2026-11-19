// Projects and their per-platform discovery settings.
import { PLATFORMS, type MatchingMode, type Platform, type PlatformFilters, type Project, type ProjectInput, type ProjectPlatform } from '@shared/types'
import { fromJson, stmt, toJson, type DB } from '../database'

export interface ProjectRow {
  id: string; user_id: string; organization_id: string | null; name: string; description: string; context: string; brand_rules: string
  matching_mode: string; required_keyword_groups: string; exclude_keywords: string; auto_generate: number; web_search: number; ai_match: number
  created_at: number; updated_at: number; deleted_at: number | null; owner_name?: string | null
}
interface PlatformRow {
  project_id: string; platform: string; enabled: number; search_queries: string; required_keyword_groups: string; exclude_keywords: string; filters: string
}

export const emptyPlatform = (platform: Platform): ProjectPlatform => ({ platform, enabled: false, searchQueries: [], requiredKeywordGroups: [], excludeKeywords: [], filters: {} })

// AI match is stored as a flag (ai_match); its matching_mode column keeps high_recall.
const storedMode = (m: MatchingMode): string => (m === 'ai' ? 'high_recall' : m)

export function insertProject(db: DB, id: string, userId: string, p: ProjectInput, now = Date.now()): void {
  db.transaction(() => {
    stmt(db, `INSERT INTO projects (id, user_id, name, description, context, brand_rules, matching_mode, required_keyword_groups, exclude_keywords, auto_generate, web_search, ai_match, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, userId, p.name, p.description, p.context, p.brandRules, storedMode(p.matchingMode),
      toJson(p.requiredKeywordGroups), toJson(p.excludeKeywords), p.autoGenerate ? 1 : 0, p.webSearch ? 1 : 0, p.matchingMode === 'ai' ? 1 : 0, now, now)
    savePlatforms(db, id, p.platforms)
  })()
}

export function updateProject(db: DB, id: string, p: ProjectInput, now = Date.now()): void {
  db.transaction(() => {
    stmt(db, `UPDATE projects SET name = ?, description = ?, context = ?, brand_rules = ?, matching_mode = ?, required_keyword_groups = ?,
      exclude_keywords = ?, auto_generate = ?, web_search = ?, ai_match = ?, updated_at = ? WHERE id = ?`).run(p.name, p.description, p.context, p.brandRules, storedMode(p.matchingMode),
      toJson(p.requiredKeywordGroups), toJson(p.excludeKeywords), p.autoGenerate ? 1 : 0, p.webSearch ? 1 : 0, p.matchingMode === 'ai' ? 1 : 0, now, id)
    savePlatforms(db, id, p.platforms)
  })()
}

function savePlatforms(db: DB, id: string, platforms: Record<Platform, ProjectPlatform>): void {
  for (const platform of PLATFORMS) {
    const c = platforms[platform] || emptyPlatform(platform)
    stmt(db, `INSERT INTO project_platforms (project_id, platform, enabled, search_queries, required_keyword_groups, exclude_keywords, filters)
      VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (project_id, platform) DO UPDATE SET enabled = excluded.enabled, search_queries = excluded.search_queries,
      required_keyword_groups = excluded.required_keyword_groups, exclude_keywords = excluded.exclude_keywords, filters = excluded.filters`)
      .run(id, platform, c.enabled ? 1 : 0, toJson(c.searchQueries), toJson(c.requiredKeywordGroups), toJson(c.excludeKeywords), toJson(c.filters || {}))
  }
}

export function softDeleteProject(db: DB, id: string, now = Date.now()): void {
  stmt(db, 'UPDATE projects SET deleted_at = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL').run(now, now, id)
}

const SELECT = 'SELECT p.*, u.name AS owner_name FROM projects p LEFT JOIN users u ON u.id = p.user_id'
export function getProjectRow(db: DB, id: string): ProjectRow | undefined {
  return stmt(db, `${SELECT} WHERE p.id = ? AND p.deleted_at IS NULL`).get(id) as ProjectRow | undefined
}
// userId: that user's projects; undefined: everyone's (administrators).
export function listProjectRows(db: DB, userId?: string): ProjectRow[] {
  return (userId
    ? stmt(db, `${SELECT} WHERE p.user_id = ? AND p.deleted_at IS NULL ORDER BY p.name COLLATE NOCASE`).all(userId)
    : stmt(db, `${SELECT} WHERE p.deleted_at IS NULL ORDER BY p.name COLLATE NOCASE`).all()) as ProjectRow[]
}

export function projectStats(db: DB, id: string): Project['stats'] {
  const p = stmt(db, "SELECT COUNT(*) AS posts, SUM(status = 'new') AS fresh, MAX(fetched_at) AS last FROM discovered_posts WHERE project_id = ?").get(id) as { posts: number; fresh: number | null; last: number | null }
  const c = stmt(db, "SELECT COUNT(*) AS n FROM comments WHERE project_id = ? AND status = 'posted'").get(id) as { n: number }
  return { posts: p.posts, newPosts: p.fresh ?? 0, comments: c.n, ...(p.last ? { lastDiscoveryAt: p.last } : {}) }
}

export function toProject(db: DB, r: ProjectRow): Project {
  const platforms = Object.fromEntries(PLATFORMS.map((p) => [p, emptyPlatform(p)])) as Record<Platform, ProjectPlatform>
  for (const pr of stmt(db, 'SELECT * FROM project_platforms WHERE project_id = ?').all(r.id) as PlatformRow[]) {
    const platform = pr.platform as Platform
    platforms[platform] = {
      platform, enabled: !!pr.enabled, searchQueries: fromJson<string[]>(pr.search_queries, []),
      requiredKeywordGroups: fromJson<string[][]>(pr.required_keyword_groups, []), excludeKeywords: fromJson<string[]>(pr.exclude_keywords, []),
      filters: fromJson<PlatformFilters>(pr.filters, {}),
    }
  }
  return {
    id: r.id, userId: r.user_id, ownerName: r.owner_name ?? undefined, name: r.name, description: r.description, context: r.context,
    brandRules: r.brand_rules, matchingMode: (r.ai_match ? 'ai' : r.matching_mode) as MatchingMode, requiredKeywordGroups: fromJson<string[][]>(r.required_keyword_groups, []),
    excludeKeywords: fromJson<string[]>(r.exclude_keywords, []), autoGenerate: !!r.auto_generate, webSearch: !!r.web_search, platforms,
    createdAt: r.created_at, updatedAt: r.updated_at, stats: projectStats(db, r.id),
  }
}
