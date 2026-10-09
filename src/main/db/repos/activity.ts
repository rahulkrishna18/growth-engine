// Append-only activity log: who did what (sign-in, users, projects, discovery, ...).
import type { ActivityEntry, Platform } from '@shared/types'
import { stmt, type DB } from '../database'

export interface NewActivity {
  userId?: string | null; userName?: string | null; projectId?: string | null; action: string
  entityType?: string; entityId?: string; platform?: Platform; status?: 'success' | 'failure'; detail?: string
}

export function logActivity(db: DB, a: NewActivity, now = Date.now()): void {
  stmt(db, `INSERT INTO activity_log (user_id, user_name, project_id, action, entity_type, entity_id, platform, status, detail, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(a.userId ?? null, a.userName ?? null, a.projectId ?? null, a.action,
    a.entityType ?? null, a.entityId ?? null, a.platform ?? null, a.status ?? 'success', a.detail ?? null, now)
}

interface Row {
  id: number; user_id: string | null; user_name: string | null; project_id: string | null; action: string; entity_type: string | null
  entity_id: string | null; platform: string | null; status: string; detail: string | null; created_at: number
}
export function recentActivity(db: DB, opts: { userId?: string; limit?: number } = {}): ActivityEntry[] {
  const rows = (opts.userId
    ? stmt(db, 'SELECT * FROM activity_log WHERE user_id = ? ORDER BY created_at DESC, id DESC LIMIT ?').all(opts.userId, opts.limit ?? 200)
    : stmt(db, 'SELECT * FROM activity_log ORDER BY created_at DESC, id DESC LIMIT ?').all(opts.limit ?? 200)) as Row[]
  return rows.map((r) => ({
    id: r.id, userId: r.user_id ?? undefined, userName: r.user_name ?? undefined, projectId: r.project_id ?? undefined, action: r.action,
    entityType: r.entity_type ?? undefined, entityId: r.entity_id ?? undefined, platform: (r.platform as Platform) ?? undefined,
    status: r.status as ActivityEntry['status'], detail: r.detail ?? undefined, createdAt: r.created_at,
  }))
}
