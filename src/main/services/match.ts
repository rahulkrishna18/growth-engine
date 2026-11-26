// How well each found post matches the product (T02, D9). The AI scores the
// project's unscored posts, 25 per request, each cut to 3,000 characters;
// Discovery then shows strong matches (70 and above) and keeps moderate
// (40 to 69) and weak (below 40) ones a click away. Runs after "Find new
// posts" in the background, or when the person asks; one run per project at
// a time. A run scores every unscored post, including posts found while it
// runs, with 3 requests at a time; the AI limits (100 requests per person per
// hour, 250 a day for the app) are the only cap. A post the AI leaves out of
// its answer is sent up to 3 more times.
import type { MatchRun, PublicUser, Result } from '@shared/types'
import { db } from '../db'
import { countUnscored, saveMatches, unscoredPosts, type MatchInput } from '../db/repos/posts'
import { runAi } from './ai/client'
import { aiStatusBase } from './ai/config'
import { MATCH_BATCH, MATCH_SCHEMA, matchPrompt, matchSystem } from './ai/prompts'
import { postEvents } from './events'
import { logError } from './logger'
import { cleanScores } from './match-text'
import { projectFor } from './projects'

const PARALLEL = 3
const MAX_TRIES = 4
const running = new Map<string, { scored: number; total: number }>()
const lastError = new Map<string, string>()     // why the last run stopped early (cleared by the next run)
const again = new Map<string, PublicUser>()     // posts found while a run was going: one more run after it
export const isScoring = (projectId: string): boolean => running.has(projectId)
export const scoringState = (projectId: string): { progress?: { scored: number; total: number }; error?: string } =>
  ({ progress: running.get(projectId), error: lastError.get(projectId) })

export async function scoreProject(user: PublicUser, projectId: string): Promise<Result<MatchRun>> {
  const project = projectFor(user, projectId)
  if (!project) return { ok: false, error: 'That project does not exist or is not yours.' }
  if (!aiStatusBase().configured) return { ok: false, error: 'AI is not set up yet, so posts cannot be scored.', code: 'AI_NOT_CONFIGURED' }
  if (running.has(project.id)) return { ok: false, error: 'This project\'s posts are being scored already.', code: 'BUSY' }
  const progress = { scored: 0, total: countUnscored(db(), project.id) }
  running.set(project.id, progress)
  lastError.delete(project.id)
  postEvents.emit('changed', project.id)
  const run: MatchRun = { scored: 0, left: 0, calls: 0 }
  const tries = new Map<string, number>()    // posts left out of an answer, and how often
  const inFlight = new Set<string>()
  let failure: Error | null = null
  const nextBatch = (): MatchInput[] => {
    const batch = unscoredPosts(db(), project.id, MATCH_BATCH + tries.size + inFlight.size)
      .filter((p) => !inFlight.has(p.id) && (tries.get(p.id) || 0) < MAX_TRIES).slice(0, MATCH_BATCH)
    for (const p of batch) inFlight.add(p.id)
    return batch
  }
  // Each worker takes the next 25 unscored posts until none are left or a request fails.
  const worker = async (): Promise<void> => {
    while (!failure) {
      const batch = nextBatch()
      if (!batch.length) return
      run.calls += 1
      try {
        const r = await runAi<{ items: unknown }>({ kind: 'match_score', user, projectId: project.id, effort: 'medium', system: matchSystem(project), prompt: matchPrompt(batch), schema: MATCH_SCHEMA })
        const scores = cleanScores(r.data.items, batch.map((p) => p.id))
        saveMatches(db(), project.id, scores)
        run.scored += scores.length
        const got = new Set(scores.map((s) => s.id))
        for (const p of batch) if (!got.has(p.id)) tries.set(p.id, (tries.get(p.id) || 0) + 1)
      } catch (e) {
        failure = e as Error
      } finally {
        for (const p of batch) inFlight.delete(p.id)
        progress.scored = run.scored
        progress.total = run.scored + countUnscored(db(), project.id)
        postEvents.emit('changed', project.id)
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: PARALLEL }, worker))
  } finally {
    running.delete(project.id)
    run.left = countUnscored(db(), project.id)
    if (failure) {
      lastError.set(project.id, (failure as Error).message)
      logError(`[match] ${project.name}: stopped after ${run.scored} posts: ${(failure as Error).message}`)
    }
    postEvents.emit('changed', project.id)
    const next = again.get(project.id)
    again.delete(project.id)
    if (next && !failure) scoreInBackground(next, project.id)
  }
  if (failure && !run.scored) return { ok: false, error: (failure as Error).message, code: (failure as { code?: string }).code }
  return { ok: true, value: run }
}

// After "Find new posts": score what is new without holding up the results.
// While a run is going, its workers pick up new posts; one more run follows
// in case they had already finished.
export function scoreInBackground(user: PublicUser, projectId: string): void {
  if (!aiStatusBase().configured) return
  if (running.has(projectId)) { again.set(projectId, user); return }
  scoreProject(user, projectId).then((r) => { if (!r.ok && r.code !== 'BUSY') logError(`[match] ${r.error}`) }, (e) => logError(`[match] ${(e as Error).message}`))
}
