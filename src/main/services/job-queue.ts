// Job queue. One lane per platform: jobs of a platform run one at a time (its
// worker's browser.js shares one browser), platforms run in parallel. User
// actions go before background checks. Writes (comment, publish, edit,
// delete) keep a minimum gap per platform and are never retried
// automatically: browser.js marks a write that may have reached the site
// (submissionPhase), and repeating it could post twice.
import { randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import {
  PLATFORMS, PLATFORM_LABEL, WRITE_KINDS,
  type Job, type JobKind, type JobOutcome, type JobRequest, type Platform,
} from '@shared/types'
import { db } from '../db'
import { markInterruptedJobs, recentJobs, upsertJob } from '../db/repos/jobs'
import { log, logError } from './logger'
import { workerRequest } from './workers'

// Jobs kept in memory for the Activity list; the database keeps all of them.
const KEEP_JOBS = 300
const WRITE_GAP_MS = 10_000

const LABELS: Record<JobKind, string> = {
  status: 'Check connection', discover: 'Search', comment: 'Comment', publish: 'Publish post',
  editPost: 'Edit post', deletePost: 'Delete post', verifyRedditPost: 'Verify Reddit post',
  findRedditPost: 'Find Reddit post', redditCounts: 'Reddit counts', healthCheck: 'Health check', diagnostics: 'Diagnostics',
  engagement: 'Engagement check', findComment: 'Find our comment', readHistory: 'Read your posts for your writing style', findPosts: 'Find your posts',
}

interface Lane { running: Job | null; paused: boolean; lastWriteAt: number }
interface Waiter { resolve(outcome: JobOutcome): void }

class JobQueue extends EventEmitter {
  private jobs: Job[]
  private lanes = new Map<Platform, Lane>(PLATFORMS.map((p) => [p, { running: null, paused: false, lastWriteAt: 0 }]))
  private waiters = new Map<string, Waiter>()

  constructor() {
    super()
    // Jobs from a previous run that never finished: report, do not rerun.
    markInterruptedJobs(db(), Date.now())
    this.jobs = recentJobs(db(), KEEP_JOBS).reverse() // oldest first, like enqueue order
  }

  // Newest first; `visible` limits it to what the signed-in person may see.
  list(visible: (job: Job) => boolean = () => true): Job[] { return [...this.jobs].reverse().filter(visible) }

  busy(): boolean { return [...this.lanes.values()].some((l) => l.running) }

  // userId: who asked for it (set by the main process, never by the UI);
  // none for the app's own background checks.
  enqueue<T = unknown>(request: JobRequest & { userId?: string }): Promise<JobOutcome<T>> {
    const job: Job = {
      id: randomUUID(), kind: request.kind, platform: request.platform,
      label: request.label || `${LABELS[request.kind]} · ${PLATFORM_LABEL[request.platform]}`,
      args: request.args || {}, status: 'queued', background: !!request.background, createdAt: Date.now(),
      ...(request.userId ? { userId: request.userId } : {}), ...(request.projectId ? { projectId: request.projectId } : {}),
    }
    this.jobs.push(job)
    if (this.jobs.length > KEEP_JOBS) this.jobs.splice(0, this.jobs.length - KEEP_JOBS)
    this.changed(job)
    const done = new Promise<JobOutcome<T>>((resolve) => this.waiters.set(job.id, { resolve: resolve as (o: JobOutcome) => void }))
    this.pump(job.platform)
    return done
  }

  // Signing out: that person's jobs that have not started yet are cancelled.
  cancelQueuedOf(userId: string): number {
    const mine = this.jobs.filter((j) => j.status === 'queued' && j.userId === userId)
    for (const job of mine) this.finish(job, { status: 'cancelled', error: { message: 'Cancelled when you signed out.', code: 'CANCELLED' } })
    return mine.length
  }

  get(id: string): Job | undefined { return this.jobs.find((j) => j.id === id) }

  cancel(id: string): boolean {
    const job = this.jobs.find((j) => j.id === id)
    if (!job || job.status !== 'queued') return false
    this.finish(job, { status: 'cancelled', error: { message: 'Cancelled.', code: 'CANCELLED' } })
    return true
  }

  // While a platform's sign-in window is open its session is being replaced,
  // so its jobs wait.
  pause(platform: Platform, paused: boolean): void {
    this.lanes.get(platform)!.paused = paused
    if (!paused) this.pump(platform)
  }

  private next(platform: Platform): Job | undefined {
    const queued = this.jobs.filter((j) => j.platform === platform && j.status === 'queued')
    return queued.find((j) => !j.background) || queued[0]
  }

  private async pump(platform: Platform): Promise<void> {
    const lane = this.lanes.get(platform)!
    if (lane.running || lane.paused) return
    const job = this.next(platform)
    if (!job) return
    lane.running = job
    job.status = 'running'
    job.startedAt = Date.now()
    this.changed(job)
    try {
      const isWrite = WRITE_KINDS.includes(job.kind)
      if (isWrite) {
        const wait = lane.lastWriteAt + WRITE_GAP_MS - Date.now()
        if (wait > 0) await new Promise((r) => setTimeout(r, wait))
      }
      const response = await workerRequest(platform, job.kind, { ...job.args, platform })
      if (isWrite) lane.lastWriteAt = Date.now()
      if (response.ok) this.finish(job, { status: 'succeeded', result: response.value })
      else this.finish(job, { status: 'failed', error: { message: response.error || 'Failed.', code: response.code, submissionPhase: response.submissionPhase } })
    } catch (e) {
      this.finish(job, { status: 'failed', error: { message: String((e as Error)?.message || e) } })
    } finally {
      lane.running = null
      this.pump(platform)
    }
  }

  private finish(job: Job, patch: Partial<Job>): void {
    Object.assign(job, patch, { finishedAt: Date.now() })
    if (job.status === 'failed' && !job.background) log(`${job.label} failed: ${job.error?.message}${job.error?.code ? ` [${job.error.code}]` : ''}`, 'error')
    this.changed(job)
    const waiter = this.waiters.get(job.id)
    if (!waiter) return
    this.waiters.delete(job.id)
    waiter.resolve(job.status === 'succeeded'
      ? { ok: true, jobId: job.id, value: job.result }
      : { ok: false, jobId: job.id, error: job.error?.message || job.status, code: job.error?.code, submissionPhase: job.error?.submissionPhase })
  }

  private changed(job: Job): void {
    // One row per change. A failed write is logged, never allowed to stop the queue.
    try { upsertJob(db(), job) } catch (e) { logError(`Could not save job ${job.id}: ${(e as Error).message}`) }
    this.emit('job', job)
  }
}

// Created on first use, after the app has set its data folder.
let instance: JobQueue | null = null
export function jobQueue(): JobQueue {
  if (!instance) instance = new JobQueue()
  return instance
}
