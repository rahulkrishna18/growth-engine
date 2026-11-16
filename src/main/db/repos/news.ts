// News for a project (T05): its news topics and the stories read for it.
import { randomUUID } from 'node:crypto'
import type { NewsItem } from '@shared/types'
import { fromJson, stmt, toJson, type DB } from '../database'

interface NewsRow {
  id: string; project_id: string; story_key: string; title: string; outlet: string; link: string; published_at: number | null; coverage: number
  topic: string; relevance: number | null; why: string; angle: string; status: NewsItem['status']; fetched_at: number; ranked_at: number | null
}
const toItem = (r: NewsRow): NewsItem => ({
  id: r.id, title: r.title, outlet: r.outlet, link: r.link, publishedAt: r.published_at, coverage: r.coverage, topic: r.topic,
  relevance: r.relevance, why: r.why, angle: r.angle, status: r.status,
})

export const getNewsTopics = (db: DB, projectId: string): string[] =>
  fromJson<string[]>((stmt(db, 'SELECT news_topics FROM projects WHERE id = ?').get(projectId) as { news_topics: string } | undefined)?.news_topics, [])
export const setNewsTopics = (db: DB, projectId: string, topics: string[]): void => { stmt(db, 'UPDATE projects SET news_topics = ? WHERE id = ?').run(toJson(topics), projectId) }

// Stories already known for the project (any status), so a refresh adds only new ones.
export function knownStoryKeys(db: DB, projectId: string): Set<string> {
  return new Set((db.prepare('SELECT story_key FROM news_items WHERE project_id = ?').all(projectId) as { story_key: string }[]).map((r) => r.story_key))
}

export function insertNews(db: DB, projectId: string, items: { key: string; title: string; outlet: string; link: string; publishedAt: number | null; coverage: number; topic: string }[], now = Date.now()): number {
  const insert = stmt(db, `INSERT OR IGNORE INTO news_items (id, project_id, story_key, title, outlet, link, published_at, coverage, topic, fetched_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
  let added = 0
  db.transaction(() => { for (const i of items) added += insert.run(randomUUID(), projectId, i.key, i.title, i.outlet, i.link, i.publishedAt, i.coverage, i.topic, now).changes })()
  return added
}

// Not ranked yet, the most covered and newest first.
export function unrankedNews(db: DB, projectId: string, limit: number): NewsItem[] {
  return (db.prepare(`SELECT * FROM news_items WHERE project_id = ? AND ranked_at IS NULL AND status = 'new'
    ORDER BY coverage DESC, COALESCE(published_at, fetched_at) DESC LIMIT ?`).all(projectId, limit) as NewsRow[]).map(toItem)
}

export function saveRanking(db: DB, ranked: { id: string; relevance: number; why: string; angle: string }[], now = Date.now()): void {
  const update = stmt(db, 'UPDATE news_items SET relevance = ?, why = ?, angle = ?, ranked_at = ? WHERE id = ?')
  db.transaction(() => { for (const r of ranked) update.run(r.relevance, r.why, r.angle, now, r.id) })()
}

// New and drafted stories from the last `days`: relevance, then trending, then newest.
export function listNews(db: DB, projectId: string, since: number): NewsItem[] {
  return (db.prepare(`SELECT * FROM news_items WHERE project_id = ? AND status != 'dismissed' AND COALESCE(published_at, fetched_at) >= ?
    ORDER BY COALESCE(relevance, -1) DESC, coverage DESC, COALESCE(published_at, fetched_at) DESC`).all(projectId, since) as NewsRow[]).map(toItem)
}

export function getNews(db: DB, id: string): (NewsItem & { projectId: string }) | undefined {
  const r = stmt(db, 'SELECT * FROM news_items WHERE id = ?').get(id) as NewsRow | undefined
  return r ? { ...toItem(r), projectId: r.project_id } : undefined
}
export const setNewsStatus = (db: DB, id: string, status: NewsItem['status']): void => { stmt(db, 'UPDATE news_items SET status = ? WHERE id = ?').run(status, id) }
export const lastNewsFetch = (db: DB, projectId: string): number | null =>
  (stmt(db, 'SELECT MAX(fetched_at) AS at FROM news_items WHERE project_id = ?').get(projectId) as { at: number | null }).at
