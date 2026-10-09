// Application users and their sessions.
import type { PublicUser, Role } from '@shared/types'
import { stmt, type DB } from '../database'

export interface UserRow {
  id: string; email: string; name: string; password_hash: string | null; role: string; account_type: string
  organization_id: string | null; auth_provider: string; external_id: string | null; active: number
  created_at: number; updated_at: number; last_login_at: number | null
}

export function toPublicUser(r: UserRow): PublicUser {
  const u: PublicUser = {
    id: r.id, email: r.email, name: r.name, role: r.role as Role, active: !!r.active,
    accountType: r.account_type as PublicUser['accountType'], authProvider: r.auth_provider as PublicUser['authProvider'], createdAt: r.created_at,
  }
  if (r.last_login_at !== null) u.lastLoginAt = r.last_login_at
  return u
}

export const normalizeEmail = (email: string): string => String(email || '').trim().toLowerCase()

export function countUsers(db: DB): number { return (stmt(db, 'SELECT COUNT(*) AS n FROM users').get() as { n: number }).n }
export function countActiveAdmins(db: DB): number {
  return (stmt(db, "SELECT COUNT(*) AS n FROM users WHERE role = 'admin' AND active = 1").get() as { n: number }).n
}
export function findUserByEmail(db: DB, email: string): UserRow | undefined {
  return stmt(db, 'SELECT * FROM users WHERE email = ?').get(normalizeEmail(email)) as UserRow | undefined
}
export function findUserById(db: DB, id: string): UserRow | undefined {
  return stmt(db, 'SELECT * FROM users WHERE id = ?').get(id) as UserRow | undefined
}
export function listUsers(db: DB): UserRow[] {
  return stmt(db, 'SELECT * FROM users ORDER BY active DESC, name COLLATE NOCASE').all() as UserRow[]
}

export function insertUser(db: DB, u: { id: string; email: string; name: string; passwordHash: string; role: Role }, now = Date.now()): void {
  stmt(db, `INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .run(u.id, normalizeEmail(u.email), u.name.trim(), u.passwordHash, u.role, now, now)
}
export function updateUser(db: DB, id: string, patch: { name?: string; role?: Role; active?: boolean }, now = Date.now()): void {
  const cur = findUserById(db, id)
  if (!cur) return
  stmt(db, 'UPDATE users SET name = ?, role = ?, active = ?, updated_at = ? WHERE id = ?').run(
    patch.name !== undefined ? patch.name.trim() : cur.name, patch.role ?? cur.role,
    patch.active === undefined ? cur.active : patch.active ? 1 : 0, now, id)
}
export function setPasswordHash(db: DB, id: string, hash: string, now = Date.now()): void {
  stmt(db, 'UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ?').run(hash, now, id)
}
export function touchLogin(db: DB, id: string, now = Date.now()): void {
  stmt(db, 'UPDATE users SET last_login_at = ? WHERE id = ?').run(now, id)
}

// The first administrator takes over what was recorded before there were users.
export function claimUnownedRecords(db: DB, userId: string): { jobs: number; createdPosts: number; comments: number } {
  return {
    jobs: stmt(db, 'UPDATE jobs SET user_id = ? WHERE user_id IS NULL AND background = 0').run(userId).changes,
    createdPosts: stmt(db, 'UPDATE created_posts SET user_id = ? WHERE user_id IS NULL').run(userId).changes,
    comments: stmt(db, 'UPDATE comments SET user_id = ? WHERE user_id IS NULL').run(userId).changes,
  }
}

// ---- sessions (only a hash of the token is stored) ----
export interface SessionRow { id: string; user_id: string; remember: number; created_at: number; last_seen_at: number; expires_at: number }

export function insertSession(db: DB, s: { id: string; userId: string; remember: boolean; expiresAt: number }, now = Date.now()): void {
  stmt(db, 'INSERT INTO sessions (id, user_id, remember, created_at, last_seen_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(s.id, s.userId, s.remember ? 1 : 0, now, now, s.expiresAt)
}
export function findLiveSession(db: DB, id: string, now = Date.now()): SessionRow | undefined {
  return stmt(db, 'SELECT * FROM sessions WHERE id = ? AND expires_at > ?').get(id, now) as SessionRow | undefined
}
export function touchSession(db: DB, id: string, expiresAt: number, now = Date.now()): void {
  stmt(db, 'UPDATE sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(now, expiresAt, id)
}
export function deleteSession(db: DB, id: string): void { stmt(db, 'DELETE FROM sessions WHERE id = ?').run(id) }
export function deleteSessionsOfUser(db: DB, userId: string): number { return stmt(db, 'DELETE FROM sessions WHERE user_id = ?').run(userId).changes }
export function deleteExpiredSessions(db: DB, now = Date.now()): number { return stmt(db, 'DELETE FROM sessions WHERE expires_at <= ?').run(now).changes }
