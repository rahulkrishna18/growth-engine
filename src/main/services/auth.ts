// Application sign-in (local accounts). One person is signed in to the app
// at a time; every IPC call is checked against them in the main process.
//
//   Passwords: bcrypt (bcryptjs, cost 12, as in the Growth Engine). At least
//   8 characters with a letter, a number and a special character (D15, new
//   passwords only); at most 72 bytes, because bcrypt ignores anything longer.
//   Sign-in: one generic error for a wrong email or password; 10 failures for
//   an email within 15 minutes lock it for the rest of that window.
//   Sessions: a random token; only its SHA-256 is stored. Without "Keep me
//   signed in" the session lives in memory (12 h). With it, the token is
//   encrypted with Electron safeStorage (macOS Keychain) in data/session.bin,
//   lasts 30 days and is renewed while used.
//
// Central login (organisation or individual accounts) can be added later: the
// users table already has auth_provider, external_id and organization_id.
import { app, safeStorage } from 'electron'
import bcrypt from 'bcryptjs'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AuthState, PublicUser, Result } from '@shared/types'
import { db } from '../db'
import { logActivity } from '../db/repos/activity'
import {
  claimUnownedRecords, countUsers, deleteExpiredSessions, deleteSession, findLiveSession, findUserByEmail, findUserById,
  insertSession, insertUser, normalizeEmail, setPasswordHash, toPublicUser, touchLogin, touchSession,
} from '../db/repos/users'
import { log } from './logger'
import { THIS_COMPUTER, osOf } from '@shared/platform'
import { missingPasswordRules } from '@shared/password'

const BCRYPT_COST = 12
const SESSION_MS = 12 * 60 * 60 * 1000
const REMEMBER_MS = 30 * 24 * 60 * 60 * 1000
const MAX_FAILURES = 10
const LOCK_WINDOW_MS = 15 * 60 * 1000
const GENERIC_FAILURE = 'The email or password is not right.'

export class AuthError extends Error { constructor(message: string, readonly code = 'NOT_SIGNED_IN') { super(message) } }

const events = new EventEmitter()
let current: { user: PublicUser; sessionId: string; remember: boolean } | null = null
const failures = new Map<string, { count: number; first: number }>()

const sessionFile = (): string => join(app.getPath('userData'), 'data', 'session.bin')
const hashToken = (token: string): string => createHash('sha256').update(token).digest('hex')
// A real hash to compare against when the email is unknown, so the time taken
// does not reveal whether an account exists. Made once, on first use.
let dummyHash: Promise<string> | null = null

export function onAuthChange(fn: (state: AuthState) => void): () => void { events.on('change', fn); return () => events.off('change', fn) }
export function authState(): AuthState { return { needsSetup: countUsers(db()) === 0, user: current ? { ...current.user } : null } }
export function currentUser(): PublicUser | null { return current ? current.user : null }
export function requireUser(): PublicUser {
  if (!current) throw new AuthError('Sign in first.')
  return current.user
}
export function requireAdmin(): PublicUser {
  const user = requireUser()
  if (user.role !== 'admin') throw new AuthError('Only an administrator can do that.', 'NOT_ALLOWED')
  return user
}
const changed = (): void => { events.emit('change', authState()) }

// ---- validation (shared with user management) ----
export function passwordProblem(password: string): string | null {
  if (typeof password !== 'string' || password.length < 8) return 'Use at least 8 characters for the password.'
  const missing = missingPasswordRules(password)
  if (missing.length) return `The password also needs ${missing.length > 1 ? `${missing.slice(0, -1).join(', ')} and ${missing[missing.length - 1]}` : missing[0]}.`
  if (Buffer.byteLength(password, 'utf8') > 72) return 'Use at most 72 bytes for the password (bcrypt ignores anything longer).'
  return null
}
export function emailProblem(email: string): string | null {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email)) ? null : 'Enter a valid email address.'
}
export function nameProblem(name: string): string | null {
  const n = String(name || '').trim()
  return n && n.length <= 120 ? null : 'Enter a name (up to 120 characters).'
}
export const hashPassword = (password: string): Promise<string> => bcrypt.hash(password, BCRYPT_COST)

// ---- first run: the administrator ----
export async function setupAdmin(input: { name: string; email: string; password: string; remember?: boolean }): Promise<Result<AuthState>> {
  if (countUsers(db()) > 0) return { ok: false, error: 'This app is already set up. Sign in instead.' }
  const problem = nameProblem(input.name) || emailProblem(input.email) || passwordProblem(input.password)
  if (problem) return { ok: false, error: problem }
  const hash = await hashPassword(input.password)
  const id = randomUUID()
  let claimed = { jobs: 0, createdPosts: 0, comments: 0 }
  db().transaction(() => {
    if (countUsers(db()) > 0) throw new Error('This app is already set up. Sign in instead.')
    insertUser(db(), { id, email: input.email, name: input.name, passwordHash: hash, role: 'admin' })
    claimed = claimUnownedRecords(db(), id)
    logActivity(db(), { userId: id, userName: input.name.trim(), action: 'app_setup', entityType: 'user', entityId: id, detail: `Administrator created; took ownership of ${claimed.jobs} earlier jobs, ${claimed.comments} comments and ${claimed.createdPosts} posts.` })
  })()
  log(`[auth] administrator created; earlier records assigned: ${claimed.jobs} jobs, ${claimed.comments} comments, ${claimed.createdPosts} posts`)
  return startSession(id, !!input.remember)
}

// ---- sign up: anyone can create an account on this Mac ----
// The first account is the administrator (setupAdmin); later ones are members,
// signed in straight away. Accounts exist only in this Mac's database.
export async function signUp(input: { name: string; email: string; password: string; remember?: boolean }): Promise<Result<AuthState>> {
  if (countUsers(db()) === 0) return setupAdmin(input)
  const problem = nameProblem(input.name) || emailProblem(input.email) || passwordProblem(input.password)
  if (problem) return { ok: false, error: problem }
  if (findUserByEmail(db(), input.email)) return { ok: false, error: `An account with this email already exists on ${THIS_COMPUTER[osOf(process.platform)]}. Sign in instead.` }
  const hash = await hashPassword(input.password)
  const id = randomUUID()
  try {
    insertUser(db(), { id, email: input.email, name: input.name, passwordHash: hash, role: 'member' })
  } catch {
    return { ok: false, error: `An account with this email already exists on ${THIS_COMPUTER[osOf(process.platform)]}. Sign in instead.` }
  }
  logActivity(db(), { userId: id, userName: input.name.trim(), action: 'sign_up', entityType: 'user', entityId: id, detail: 'Created their own member account.' })
  log(`[auth] member signed up: ${normalizeEmail(input.email)}`)
  return startSession(id, !!input.remember)
}

// ---- sign in / out ----
export async function signIn(input: { email: string; password: string; remember?: boolean }): Promise<Result<AuthState>> {
  const email = normalizeEmail(input.email)
  const now = Date.now()
  const f = failures.get(email)
  if (f && now - f.first < LOCK_WINDOW_MS && f.count >= MAX_FAILURES) {
    return { ok: false, error: 'Too many attempts for this email. Wait 15 minutes and try again.', code: 'LOCKED' }
  }
  const row = findUserByEmail(db(), email)
  const ok = await bcrypt.compare(String(input.password || ''), row?.password_hash || await (dummyHash ??= hashPassword(randomUUID())))
  if (!row || !ok || !row.password_hash) {
    const rec = f && now - f.first < LOCK_WINDOW_MS ? f : { count: 0, first: now }
    rec.count += 1
    failures.set(email, rec)
    if (row) logActivity(db(), { userId: row.id, userName: row.name, action: 'sign_in', status: 'failure', detail: 'Wrong password.' })
    return { ok: false, error: GENERIC_FAILURE }
  }
  if (!row.active) return { ok: false, error: 'This account is switched off. Ask an administrator to switch it back on.', code: 'INACTIVE' }
  failures.delete(email)
  return startSession(row.id, !!input.remember)
}

function startSession(userId: string, remember: boolean): Result<AuthState> {
  const token = randomBytes(32).toString('base64url')
  const sessionId = hashToken(token)
  const row = findUserById(db(), userId)!
  insertSession(db(), { id: sessionId, userId, remember, expiresAt: Date.now() + (remember ? REMEMBER_MS : SESSION_MS) })
  touchLogin(db(), userId)
  let remembered = false
  if (remember && safeStorage.isEncryptionAvailable()) {
    writeFileSync(sessionFile(), safeStorage.encryptString(token), { mode: 0o600 })
    remembered = true
  } else rmSync(sessionFile(), { force: true })
  current = { user: toPublicUser(findUserById(db(), userId)!), sessionId, remember: remembered }
  logActivity(db(), { userId, userName: row.name, action: 'sign_in', detail: remembered ? `Kept signed in on ${THIS_COMPUTER[osOf(process.platform)]}.` : undefined })
  log(`[auth] signed in: ${row.email}${remembered ? ' (kept signed in)' : ''}`)
  changed()
  return { ok: true, value: authState() }
}

export function signOut(): void {
  if (!current) return
  const { user, sessionId } = current
  deleteSession(db(), sessionId)
  rmSync(sessionFile(), { force: true })
  current = null
  logActivity(db(), { userId: user.id, userName: user.name, action: 'sign_out' })
  log(`[auth] signed out: ${user.email}`)
  changed()
}

// At start-up: resume a kept session, if any and still valid.
export function restoreSession(): void {
  deleteExpiredSessions(db())
  const file = sessionFile()
  if (!existsSync(file) || !safeStorage.isEncryptionAvailable()) return
  try {
    const token = safeStorage.decryptString(readFileSync(file))
    const session = findLiveSession(db(), hashToken(token))
    const row = session && findUserById(db(), session.user_id)
    if (!session || !row || !row.active) { rmSync(file, { force: true }); return }
    touchSession(db(), session.id, Date.now() + REMEMBER_MS)
    touchLogin(db(), row.id)
    current = { user: toPublicUser(row), sessionId: session.id, remember: true }
    log(`[auth] kept session resumed: ${row.email}`)
  } catch (e) {
    log(`[auth] could not resume the kept session (${(e as Error).message}); sign in again.`, 'warn')
    rmSync(file, { force: true })
  }
}

// Keep the signed-in user's details current after an admin edits them; sign
// them out if they were switched off.
export function refreshCurrentUser(): void {
  if (!current) return
  const row = findUserById(db(), current.user.id)
  if (!row || !row.active) { signOut(); return }
  current.user = toPublicUser(row)
  changed()
}

export async function changeOwnPassword(oldPassword: string, newPassword: string): Promise<Result> {
  const user = requireUser()
  const row = findUserById(db(), user.id)
  if (!row?.password_hash || !(await bcrypt.compare(String(oldPassword || ''), row.password_hash))) return { ok: false, error: 'The current password is not right.' }
  const problem = passwordProblem(newPassword)
  if (problem) return { ok: false, error: problem }
  setPasswordHash(db(), user.id, await hashPassword(newPassword))
  logActivity(db(), { userId: user.id, userName: user.name, action: 'password_changed', entityType: 'user', entityId: user.id })
  return { ok: true, value: undefined }
}
