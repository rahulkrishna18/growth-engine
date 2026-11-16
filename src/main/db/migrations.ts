// Versioned schema migrations. The database's PRAGMA user_version is the
// number of the last migration applied. Each migration runs in its own
// transaction together with the version bump, so it is all-or-nothing.
// Never edit a released migration; add a new one.
import type { DB } from './database'
import { importLegacyJson, type LegacyImportResult } from './legacy-import'
import { SQL_001_CORE, SQL_003_USERS, SQL_004_PROJECTS, SQL_005_AI, SQL_006_ANALYTICS, SQL_007_STYLE, SQL_008_NEWS } from './schema'

export interface MigrationContext {
  dataDir: string                      // <userData>/data (legacy JSON files live here)
  legacy?: LegacyImportResult          // set by migration 2
}
export interface Migration { version: number; name: string; up(db: DB, ctx: MigrationContext): void }

export const MIGRATIONS: Migration[] = [
  { version: 1, name: 'core tables (settings, social accounts, jobs, created posts)', up: (db) => db.exec(SQL_001_CORE) },
  { version: 2, name: 'import the JSON files used before SQLite', up: (db, ctx) => { ctx.legacy = importLegacyJson(db, ctx.dataDir) } },
  { version: 3, name: 'users, sessions, activity log', up: (db) => db.exec(SQL_003_USERS) },
  { version: 4, name: 'projects, discovered posts, comments', up: (db) => db.exec(SQL_004_PROJECTS) },
  { version: 5, name: 'AI suggestions and usage', up: (db) => db.exec(SQL_005_AI) },
  { version: 6, name: 'analytics: comment IDs, engagement targets and snapshots', up: (db) => db.exec(SQL_006_ANALYTICS) },
  { version: 7, name: 'writing style: profiles and samples', up: (db) => db.exec(SQL_007_STYLE) },
  { version: 8, name: 'news: topics per project and stories', up: (db) => db.exec(SQL_008_NEWS) },
]
export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].version

export const schemaVersion = (db: DB): number => db.pragma('user_version', { simple: true }) as number

export function pendingMigrations(db: DB): Migration[] {
  const current = schemaVersion(db)
  return MIGRATIONS.filter((m) => m.version > current)
}

export function runMigrations(db: DB, ctx: MigrationContext): { from: number; to: number; applied: string[] } {
  const from = schemaVersion(db)
  if (from > LATEST_VERSION) throw new Error(`This data was written by a newer version of the app (schema ${from}, this app knows ${LATEST_VERSION}). Update the app.`)
  const applied: string[] = []
  for (const m of pendingMigrations(db)) {
    db.transaction(() => {
      m.up(db, ctx)
      db.pragma(`user_version = ${m.version}`)
    })()
    applied.push(`${m.version} ${m.name}`)
  }
  return { from, to: schemaVersion(db), applied }
}
