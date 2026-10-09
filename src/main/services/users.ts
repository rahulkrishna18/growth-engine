// User management (administrators only). People are switched off, never
// deleted, so their history, projects and reports keep their owner.
import { randomUUID } from 'node:crypto'
import type { NewUserInput, PublicUser, Result, Role } from '@shared/types'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import {
  countActiveAdmins, deleteSessionsOfUser, findUserByEmail, findUserById, insertUser, listUsers as listRows,
  setPasswordHash, toPublicUser, updateUser as updateRow,
} from '../db/repos/users'
import { emailProblem, hashPassword, nameProblem, passwordProblem, refreshCurrentUser, requireAdmin } from './auth'

const ROLES: Role[] = ['admin', 'member']

export function listUsers(): PublicUser[] {
  requireAdmin()
  return listRows(db()).map(toPublicUser)
}

export async function createUser(input: NewUserInput): Promise<Result<PublicUser>> {
  const admin = requireAdmin()
  const problem = nameProblem(input.name) || emailProblem(input.email) || passwordProblem(input.password) || (ROLES.includes(input.role) ? null : 'Choose a role.')
  if (problem) return { ok: false, error: problem }
  if (findUserByEmail(db(), input.email)) return { ok: false, error: 'Someone already uses that email.' }
  const id = randomUUID()
  insertUser(db(), { id, email: input.email, name: input.name, passwordHash: await hashPassword(input.password), role: input.role })
  logActivity(db(), { userId: admin.id, userName: admin.name, action: 'user_created', entityType: 'user', entityId: id, detail: `${input.name.trim()} (${input.role})` })
  return { ok: true, value: toPublicUser(findUserById(db(), id)!) }
}

export function updateUser(id: string, patch: { name?: string; role?: Role; active?: boolean }): Result<PublicUser> {
  const admin = requireAdmin()
  const target = findUserById(db(), id)
  if (!target) return { ok: false, error: 'That user does not exist.' }
  if (patch.name !== undefined) { const p = nameProblem(patch.name); if (p) return { ok: false, error: p } }
  if (patch.role !== undefined && !ROLES.includes(patch.role)) return { ok: false, error: 'Choose a role.' }
  const losesAdmin = target.role === 'admin' && !!target.active && (patch.role === 'member' || patch.active === false)
  if (losesAdmin && countActiveAdmins(db()) <= 1) return { ok: false, error: 'Keep at least one active administrator.' }
  updateRow(db(), id, patch)
  if (patch.active === false) deleteSessionsOfUser(db(), id)
  const changes = [patch.name !== undefined && 'name', patch.role && `role ${patch.role}`, patch.active !== undefined && (patch.active ? 'switched on' : 'switched off')].filter(Boolean).join(', ')
  logActivity(db(), { userId: admin.id, userName: admin.name, action: 'user_updated', entityType: 'user', entityId: id, detail: `${target.name}: ${changes}` })
  refreshCurrentUser()
  return { ok: true, value: toPublicUser(findUserById(db(), id)!) }
}

export async function resetPassword(id: string, password: string): Promise<Result> {
  const admin = requireAdmin()
  const target = findUserById(db(), id)
  if (!target) return { ok: false, error: 'That user does not exist.' }
  const problem = passwordProblem(password)
  if (problem) return { ok: false, error: problem }
  setPasswordHash(db(), id, await hashPassword(password))
  if (id !== admin.id) deleteSessionsOfUser(db(), id) // their kept sign-in ends
  logActivity(db(), { userId: admin.id, userName: admin.name, action: 'password_reset', entityType: 'user', entityId: id, detail: target.name })
  return { ok: true, value: undefined }
}
