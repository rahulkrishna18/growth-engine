// The app's database: <userData>/data/app.db. Opened once at start-up, before
// any service runs, and closed last on quit.
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openDatabase, type DB } from './database'
import { pendingMigrations, runMigrations, schemaVersion, type MigrationContext } from './migrations'

const KEEP_BACKUPS = 5
let instance: DB | null = null

export function db(): DB {
  if (!instance) throw new Error('The database is not open.')
  return instance
}
export const isDatabaseOpen = (): boolean => instance !== null

export interface InitResult { file: string; from: number; to: number; applied: string[]; backup?: string; notes: string[] }

export async function initDatabase(dataDir: string): Promise<InitResult> {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const file = join(dataDir, 'app.db')
  const database = openDatabase(file)
  const notes: string[] = []
  try {
    // Before changing an existing database, keep a copy (newest five kept).
    let backup: string | undefined
    if (schemaVersion(database) > 0 && pendingMigrations(database).length) {
      const dir = join(dataDir, 'backups')
      mkdirSync(dir, { recursive: true, mode: 0o700 })
      backup = join(dir, `app-v${schemaVersion(database)}-${new Date().toISOString().replace(/[:.]/g, '-')}.db`)
      await database.backup(backup)
      const old = readdirSync(dir).filter((f) => /^app-v\d+-.*\.db$/.test(f)).sort().reverse().slice(KEEP_BACKUPS)
      for (const f of old) rmSync(join(dir, f), { force: true })
    }
    const ctx: MigrationContext = { dataDir }
    const { from, to, applied } = runMigrations(database, ctx)
    // Legacy JSON files: renamed only now that their import has committed.
    if (ctx.legacy) {
      const { imported, skipped, files, problems } = ctx.legacy
      for (const name of files) {
        const src = join(dataDir, name)
        let dest = join(dataDir, name.replace(/\.json$/, '.imported.json'))
        if (existsSync(dest)) dest = dest.replace(/\.json$/, `-${Date.now()}.json`)
        try { renameSync(src, dest) } catch (e) { notes.push(`Could not rename ${name}: ${(e as Error).message}`) }
      }
      if (files.length) notes.push(`Imported from JSON: ${imported.jobs} jobs, ${imported.redditPosts} Reddit posts, ${imported.accounts} account states, ${imported.settings} settings${Object.values(skipped).some(Boolean) ? ` (skipped as invalid: ${JSON.stringify(skipped)})` : ''}.`)
      for (const p of problems) notes.push(`Not imported (file left in place): ${p}`)
    }
    instance = database
    return { file, from, to, applied, backup, notes }
  } catch (e) {
    database.close()
    throw e
  }
}

export function closeDatabase(): void {
  if (!instance) return
  try { instance.pragma('optimize') } catch { /* best effort */ }
  instance.close()
  instance = null
}
