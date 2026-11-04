// Discovery for a project: each enabled platform with search phrases runs the
// existing worker `discover` (platforms in parallel) with the project's
// keywords; results are cleaned (shared/normalize.ts), matched keywords noted,
// and saved without duplicates. Reddit then gets its counts and exact times
// by ID in one batched request.
import { createHash } from 'node:crypto'
import { contentKey, keywordMatches, leftOut, normalizeFoundPost, type Eligibility, type RawFoundPost } from '@shared/normalize'
import { MAX_POSTS_PER_PHRASE, PLATFORMS, PLATFORM_LABEL, type DiscoveredPost, type DiscoveryResult, type Platform, type Project, type PublicUser, type Result } from '@shared/types'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import { applyRedditCounts, getPost, upsertPosts, type IncomingPost } from '../db/repos/posts'
import { loadRelevance } from '../reused'
import { aiStatusBase } from './ai/config'
import { autoSuggest } from './ai/drafter'
import { postEvents } from './events'
import { jobQueue } from './job-queue'
import { logError } from './logger'
import { discoveryConfig, projectFor } from './projects'

export { postEvents } from './events'

export function runnablePlatforms(project: Project): Platform[] {
  return PLATFORMS.filter((p) => project.platforms[p].enabled && project.platforms[p].searchQueries.length)
}

export async function discoverProject(user: PublicUser, projectId: string, only?: Platform[]): Promise<Result<DiscoveryResult[]>> {
  const project = projectFor(user, projectId)
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  const targets = runnablePlatforms(project).filter((p) => !only || only.includes(p))
  if (!targets.length) return { ok: false, error: 'Turn on at least one platform and add search phrases in the project settings.', code: 'NOT_CONFIGURED' }
  const results = await Promise.all(targets.map((p) => discoverOne(user, project, p)))
  postEvents.emit('changed', project.id)
  return { ok: true, value: results }
}

async function discoverOne(user: PublicUser, project: Project, platform: Platform): Promise<DiscoveryResult> {
  const cfg = discoveryConfig(project, platform)
  const r = await jobQueue().enqueue<{ posts: RawFoundPost[]; ms: number; eligibility?: Eligibility }>({
    kind: 'discover', platform, userId: user.id, projectId: project.id,
    label: `Discover · ${project.name} · ${PLATFORM_LABEL[platform]}`,
    args: { queries: cfg.queries, keywords: cfg.keywords, filters: cfg.filters, limit: cfg.filters.limit ?? MAX_POSTS_PER_PHRASE },
  })
  if (!r.ok) {
    logActivity(db(), { userId: user.id, userName: user.name, projectId: project.id, platform, action: 'discovery_run', status: 'failure', detail: r.error })
    return { platform, ok: false, found: 0, added: 0, updated: 0, duplicates: 0, error: r.error, code: r.code }
  }
  const fetchedAt = Date.now()
  const incoming = toIncoming(r.value.posts, platform, fetchedAt, cfg.keywords.requiredKeywordGroups)
  const saved = upsertPosts(db(), { projectId: project.id, userId: user.id, platform, fetchedAt, posts: incoming })
  if (platform === 'reddit' && incoming.length) await addRedditCounts(user, project, incoming.map((p) => p.externalId), saved.idByExternal)
  // "Suggest replies automatically" (off by default): new posts only, in the background.
  if (project.autoGenerate && saved.added.length && aiStatusBase().configured) autoSuggest(user, project.id, saved.added)
  const result: DiscoveryResult = { platform, ok: true, found: incoming.length, added: saved.added.length, updated: saved.updated.length, duplicates: saved.duplicates }
  if (r.value.eligibility) { result.searched = r.value.eligibility.found; result.leftOut = leftOut(r.value.eligibility) }
  const searched = result.searched !== undefined ? `${result.searched} returned by the search, ` : ''
  logActivity(db(), { userId: user.id, userName: user.name, projectId: project.id, platform, action: 'discovery_run', detail: `${searched}${result.found} kept, ${result.added} new, ${result.updated} seen before, ${result.duplicates} duplicates` })
  return result
}

// Found posts as stored: cleaned, with a content hash (duplicates) and the
// project's keywords they match.
function toIncoming(raws: RawFoundPost[], platform: Platform, fetchedAt: number, groups: string[][]): IncomingPost[] {
  const { containsKeyword } = loadRelevance()
  return raws.map((raw) => {
    const clean = normalizeFoundPost({ ...raw, platform }, fetchedAt)
    return {
      ...clean, rawBody: String(raw.body || ''),
      contentHash: createHash('sha256').update(contentKey(clean)).digest('hex'),
      keywordMatches: keywordMatches(`${clean.title} ${clean.body}`, groups, containsKeyword),
    }
  })
}

// One Quick search result kept in a project's inbox (for AI drafts and a
// tracked reply). Same cleaning and duplicate checks as discovery; a post the
// project already has is returned as it is (its status and drafts kept).
export function saveFoundPost(user: PublicUser, projectId: string, raw: RawFoundPost & { platform?: string }): Result<DiscoveredPost> {
  const project = projectFor(user, projectId)
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  const platform = raw?.platform as Platform
  if (!PLATFORMS.includes(platform) || !raw.url) return { ok: false, error: 'That post cannot be saved.' }
  const fetchedAt = Date.now()
  const incoming = toIncoming([{ ...raw, query: raw.query ? `Quick search: ${raw.query}` : 'Quick search' }], platform, fetchedAt, discoveryConfig(project, platform).keywords.requiredKeywordGroups)
  const saved = upsertPosts(db(), { projectId: project.id, userId: user.id, platform, fetchedAt, posts: incoming })
  const id = saved.idByExternal.get(incoming[0].externalId)
  const post = id ? getPost(db(), id) : undefined
  if (!post) return { ok: false, error: 'The post could not be saved.' }
  postEvents.emit('changed', project.id)
  return { ok: true, value: post }
}

// Best effort: without them the posts still show, with counts as unknown.
async function addRedditCounts(user: PublicUser, project: Project, externalIds: string[], idByExternal: Map<string, string>): Promise<void> {
  const ids = externalIds.filter((id) => id.startsWith('t3_'))
  if (!ids.length) return
  const r = await jobQueue().enqueue<{ posts: Record<string, { score?: number; comments?: number; createdUtc?: number }> }>({
    kind: 'redditCounts', platform: 'reddit', userId: user.id, projectId: project.id, background: true, args: { ids },
  })
  if (!r.ok) { logError(`[discovery] Reddit counts unavailable: ${r.error}`); return }
  db().transaction(() => {
    for (const [externalId, counts] of Object.entries(r.value.posts)) {
      const id = idByExternal.get(externalId)
      if (id) applyRedditCounts(db(), id, counts)
    }
  })()
}
