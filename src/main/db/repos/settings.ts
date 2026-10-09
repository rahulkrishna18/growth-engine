// App settings (was data/settings.json): one JSON value per key.
import { fromJson, stmt, type DB } from '../database'

export function getSetting<T>(db: DB, key: string, fallback: T): T {
  const row = stmt(db, 'SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined
  return row ? fromJson<T>(row.value, fallback) : fallback
}

export function setSetting(db: DB, key: string, value: unknown, now = Date.now()): void {
  stmt(db, 'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .run(key, JSON.stringify(value), now)
}
