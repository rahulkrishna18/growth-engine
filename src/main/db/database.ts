// SQLite connection (better-sqlite3, synchronous). One connection, owned by the
// main process; the single-instance lock means one writer per data folder.
// No Electron imports here, so the unit tests can run this file directly.
import Database from 'better-sqlite3'

export type DB = Database.Database

export function openDatabase(file: string): DB {
  const db = new Database(file)
  db.pragma('journal_mode = WAL') // readers never block the writer
  db.pragma('synchronous = NORMAL') // safe with WAL, much faster than FULL
  db.pragma('foreign_keys = ON')
  db.pragma('busy_timeout = 5000')
  return db
}

// Prepared statements, compiled once per connection.
const statements = new WeakMap<DB, Map<string, Database.Statement>>()
export function stmt(db: DB, sql: string): Database.Statement {
  let cache = statements.get(db)
  if (!cache) { cache = new Map(); statements.set(db, cache) }
  let s = cache.get(sql)
  if (!s) { s = db.prepare(sql); cache.set(sql, s) }
  return s
}

// JSON columns: stored as TEXT, parsed defensively (a bad row must not break a list).
export const toJson = (value: unknown): string | null => (value === undefined ? null : JSON.stringify(value))
export function fromJson<T>(text: string | null | undefined, fallback: T): T {
  if (text === null || text === undefined || text === '') return fallback
  try { return JSON.parse(text) as T } catch { return fallback }
}
