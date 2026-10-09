// Job history (was data/jobs.json).
import type { Job, JobKind, JobStatus, Platform } from '@shared/types'
import { fromJson, stmt, toJson, type DB } from '../database'

interface JobRow {
  id: string; kind: string; platform: string; label: string; args: string; status: string; background: number
  created_at: number; started_at: number | null; finished_at: number | null; result: string | null
  error_message: string | null; error_code: string | null; submission_phase: string | null
  user_id?: string | null; project_id?: string | null
}

const UPSERT = `
INSERT INTO jobs (id, kind, platform, label, args, status, background, created_at, started_at, finished_at, result, error_message, error_code, submission_phase, user_id, project_id)
VALUES (@id, @kind, @platform, @label, @args, @status, @background, @created_at, @started_at, @finished_at, @result, @error_message, @error_code, @submission_phase, @user_id, @project_id)
ON CONFLICT (id) DO UPDATE SET
  kind = excluded.kind, platform = excluded.platform, label = excluded.label, args = excluded.args,
  status = excluded.status, background = excluded.background, created_at = excluded.created_at,
  started_at = excluded.started_at, finished_at = excluded.finished_at, result = excluded.result,
  error_message = excluded.error_message, error_code = excluded.error_code, submission_phase = excluded.submission_phase,
  user_id = excluded.user_id, project_id = excluded.project_id`

export function toJobRow(job: Job): JobRow {
  return {
    id: job.id, kind: job.kind, platform: job.platform, label: job.label, args: toJson(job.args || {}) ?? '{}',
    status: job.status, background: job.background ? 1 : 0, created_at: job.createdAt,
    started_at: job.startedAt ?? null, finished_at: job.finishedAt ?? null,
    result: job.result === undefined ? null : toJson(job.result),
    error_message: job.error?.message ?? null, error_code: job.error?.code ?? null, submission_phase: job.error?.submissionPhase ?? null,
    user_id: job.userId ?? null, project_id: job.projectId ?? null,
  }
}

function fromRow(r: JobRow): Job {
  const job: Job = {
    id: r.id, kind: r.kind as JobKind, platform: r.platform as Platform, label: r.label,
    args: fromJson<Record<string, unknown>>(r.args, {}), status: r.status as JobStatus,
    background: !!r.background, createdAt: r.created_at,
  }
  if (r.user_id) job.userId = r.user_id
  if (r.project_id) job.projectId = r.project_id
  if (r.started_at !== null) job.startedAt = r.started_at
  if (r.finished_at !== null) job.finishedAt = r.finished_at
  if (r.result !== null) job.result = fromJson<unknown>(r.result, undefined)
  if (r.error_message !== null) {
    job.error = { message: r.error_message }
    if (r.error_code) job.error.code = r.error_code
    if (r.submission_phase) job.error.submissionPhase = r.submission_phase
  }
  return job
}

export function upsertJob(db: DB, job: Job): void { stmt(db, UPSERT).run(toJobRow(job)) }

// Newest first.
export function recentJobs(db: DB, limit: number): Job[] {
  return (stmt(db, 'SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC LIMIT ?').all(limit) as JobRow[]).map(fromRow)
}

// Jobs from a previous run that never finished: report them, never rerun them.
// A write may have reached the site, so it must not be repeated blindly.
export function markInterruptedJobs(db: DB, now: number): number {
  const running = stmt(db, `UPDATE jobs SET status = 'failed', finished_at = ?, error_code = 'APP_CLOSED',
    error_message = 'The app closed while this job was running. Check the site before trying again.' WHERE status = 'running'`).run(now)
  const queued = stmt(db, `UPDATE jobs SET status = 'failed', finished_at = ?, error_code = 'APP_CLOSED',
    error_message = 'The app closed before this job ran.' WHERE status = 'queued'`).run(now)
  return running.changes + queued.changes
}
