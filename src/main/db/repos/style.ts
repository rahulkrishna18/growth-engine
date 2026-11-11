// Writing style (T07): one profile per platform, and the samples it is learned
// from: the person's own posts and comments read from the platform, or pasted
// (kept here). Replies and posts made in the app are not learned from (they
// are often AI drafts); they only take part in the copy check.
import { randomUUID } from 'node:crypto'
import type { Platform } from '@shared/types'
import { fromJson, stmt, type DB } from '../database'

export interface StyleRow {
  platform: Platform; enabled: number; keep_house_style: number; description: string; style_words: string; stats: string
  samples: number; described_at: number | null; platform_read_at: number | null; updated_by: string | null; created_at: number; updated_at: number
}
export interface StyleSample { kind: 'post' | 'comment'; text: string; at: number; source: 'platform' | 'pasted' | 'app' }

export const getStyle = (db: DB, platform: Platform): StyleRow | undefined => stmt(db, 'SELECT * FROM style_profiles WHERE platform = ?').get(platform) as StyleRow | undefined

export function saveStyle(db: DB, platform: Platform, patch: Partial<Omit<StyleRow, 'platform' | 'created_at' | 'updated_at'>>, now = Date.now()): StyleRow {
  const cur = getStyle(db, platform)
  const next = {
    enabled: 1, keep_house_style: 1, description: '', style_words: '[]', stats: '{}', samples: 0, described_at: null, platform_read_at: null, updated_by: null,
    ...(cur || {}), ...patch,
  }
  stmt(db, `INSERT INTO style_profiles (platform, enabled, keep_house_style, description, style_words, stats, samples, described_at, platform_read_at, updated_by, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (platform) DO UPDATE SET enabled = excluded.enabled, keep_house_style = excluded.keep_house_style,
    description = excluded.description, style_words = excluded.style_words, stats = excluded.stats, samples = excluded.samples, described_at = excluded.described_at,
    platform_read_at = excluded.platform_read_at, updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
    .run(platform, next.enabled ? 1 : 0, next.keep_house_style ? 1 : 0, next.description, next.style_words, next.stats, next.samples, next.described_at, next.platform_read_at, next.updated_by, cur?.created_at ?? now, now)
  return getStyle(db, platform)!
}

// Deleting the style deletes what it was learned from (the app's own posts
// and comments stay, they belong to the app's records).
export function deleteStyle(db: DB, platform: Platform): void {
  db.transaction(() => {
    stmt(db, 'DELETE FROM style_samples WHERE platform = ?').run(platform)
    stmt(db, 'DELETE FROM style_profiles WHERE platform = ?').run(platform)
  })()
}

// Samples read from the platform (deduplicated by their ID) or pasted.
export function addSamples(db: DB, platform: Platform, source: 'platform' | 'pasted', items: { kind: 'post' | 'comment'; text: string; externalId?: string | null; at?: number | null }[], now = Date.now()): number {
  const insert = stmt(db, 'INSERT OR IGNORE INTO style_samples (id, platform, source, kind, external_id, text, posted_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
  let added = 0
  db.transaction(() => {
    for (const i of items) {
      const text = String(i.text || '').trim()
      if (!text) continue
      added += insert.run(randomUUID(), platform, source, i.kind === 'post' ? 'post' : 'comment', i.externalId || null, text.slice(0, 5000), i.at ?? null, now).changes
    }
  })()
  return added
}

// What the style is learned from: newest first, read from the platform or pasted.
export function learningSamples(db: DB, platform: Platform, limit = 200): StyleSample[] {
  return db.prepare(`SELECT kind, text, COALESCE(posted_at, created_at) AS at, source FROM style_samples WHERE platform = ? ORDER BY at DESC LIMIT ?`).all(platform, limit) as StyleSample[]
}

// For the copy check: newest first, the samples and the replies and posts made in the app.
export function styleSamples(db: DB, platform: Platform, limit = 200): StyleSample[] {
  return db.prepare(`SELECT kind, text, at, source FROM (
      SELECT kind, text, COALESCE(posted_at, created_at) AS at, source FROM style_samples WHERE platform = ?
      UNION ALL SELECT 'comment', text, COALESCE(posted_at, created_at), 'app' FROM comments WHERE platform = ? AND status = 'posted'
      UNION ALL SELECT 'post', TRIM(title || CASE WHEN title != '' THEN char(10) ELSE '' END || body), COALESCE(opened_at, created_at), 'app' FROM created_posts
        WHERE platform = ? AND body != '' AND status IN ('published', 'submitted', 'live')
    ) ORDER BY at DESC LIMIT ?`).all(platform, platform, platform, limit) as StyleSample[]
}

export function sampleCounts(db: DB, platform: Platform): { platform: number; pasted: number } {
  const n = (sql: string): number => (stmt(db, sql).get(platform) as { n: number }).n
  return {
    platform: n("SELECT COUNT(*) AS n FROM style_samples WHERE platform = ? AND source = 'platform'"),
    pasted: n("SELECT COUNT(*) AS n FROM style_samples WHERE platform = ? AND source = 'pasted'"),
  }
}

export const styleWordsOf = (row: StyleRow): string[] => fromJson<string[]>(row.style_words, [])
