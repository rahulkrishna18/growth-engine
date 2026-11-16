// Analytics for the screen: totals, groups, engagement gained per day, and
// the list of posts and comments. Who sees what follows Reports (members:
// their own; administrators: everyone's, or one person's). No Electron here,
// so it is unit-tested directly.
import {
  PLATFORMS, PLATFORM_LABEL, type AnalyticsData, type AnalyticsDay, type AnalyticsGroup, type AnalyticsLimitsStatus, type AnalyticsQuery,
  type AnalyticsTotals, type EngagementItem, type EngagementKind, type EngagementMetrics, type EngagementSnapshot, type PublicUser, type Result,
} from '@shared/types'
import { dayKey, startOfDay } from '@shared/report-labels'
import { fromJson, type DB } from '../db/database'
import { snapshotsOf, targetViews, type TargetView } from '../db/repos/engagement'
import { reportScope } from './reports'

export const ITEM_LIMIT = 500
const METRICS = ['likes', 'replies', 'shares', 'views'] as const
type Metric = (typeof METRICS)[number]

export function toItem(v: TargetView): EngagementItem {
  return {
    id: v.id, kind: v.kind, platform: v.platform, projectId: v.project_id, projectName: v.project_name || (v.project_id ? 'Deleted project' : 'No project'),
    userId: v.user_id, userName: v.user_name || '', text: v.text || '', url: v.item_url || v.page_url, parentUrl: v.parent_url || '',
    publishedAt: v.published_at, state: v.state, note: v.note || '',
    needsLink: v.kind === 'post' && v.platform !== 'reddit' && !v.external_id, postId: v.kind === 'post' ? v.ref_id : null,
    undoable: !!v.by_hand && !v.external_id, extra: fromJson(v.extra, {}), metricsAt: v.metrics_at, nextCheckAt: v.next_check_at, checks: v.checks,
    likes: v.likes, replies: v.replies, shares: v.shares, views: v.views,
  }
}

// Sums per metric; a metric no item has stays null (N/A), never 0.
export function sumTotals(items: EngagementItem[]): AnalyticsTotals {
  const t: AnalyticsTotals = { items: items.length, tracked: 0, likes: null, replies: null, shares: null, views: null }
  for (const i of items) {
    if (i.metricsAt !== null) t.tracked += 1
    for (const k of METRICS) if (i[k] !== null) t[k] = (t[k] ?? 0) + (i[k] as number)
  }
  return t
}
const engagementOf = (i: EngagementMetrics): number => (i.likes ?? 0) + (i.replies ?? 0) + (i.shares ?? 0)

// Engagement gained per day in [from, to): the change between one reading and
// the one before it, on the day of the later reading. A target's first
// reading counts everything up to then. Days with no readings are 0; a metric
// that none of the targets has is null on every day.
export function dailyGains(snapshots: Map<string, EngagementSnapshot[]>, from: number, to: number, available: Record<Metric, boolean>): AnalyticsDay[] {
  const days = new Map<string, AnalyticsDay>()
  for (let at = startOfDay(from), i = 0; at < to && i < 1200; at = startOfDay(from, ++i)) {
    const key = dayKey(at)
    days.set(key, { key, likes: available.likes ? 0 : null, replies: available.replies ? 0 : null, shares: available.shares ? 0 : null, views: available.views ? 0 : null })
  }
  for (const list of snapshots.values()) {
    let prev: EngagementSnapshot | null = null
    for (const s of list) {
      if (s.at >= from && s.at < to) {
        const day = days.get(dayKey(s.at))
        if (day) for (const k of METRICS) {
          if (s[k] === null || day[k] === null) continue
          day[k] = (day[k] as number) + (s[k] as number) - (prev && prev[k] !== null ? (prev[k] as number) : 0)
        }
      }
      prev = s
    }
  }
  return [...days.values()]
}

function groups(items: EngagementItem[], key: (i: EngagementItem) => string, label: (k: string, i?: EngagementItem) => string, seed: readonly string[] = []): AnalyticsGroup[] {
  const map = new Map<string, EngagementItem[]>()
  for (const k of seed) map.set(k, [])
  for (const i of items) { const k = key(i); map.set(k, [...(map.get(k) || []), i]) }
  return [...map.entries()].map(([k, list]) => ({ key: k, label: label(k, list[0]), totals: sumTotals(list) }))
}

export function buildAnalytics(db: DB, viewer: PublicUser, q: Partial<AnalyticsQuery>, limits: AnalyticsLimitsStatus, now = Date.now()): Result<AnalyticsData> {
  const scope = reportScope(db, viewer, q)
  if (!scope.ok) return scope
  const s = scope.value
  const kinds: EngagementKind[] = Array.isArray(q.kinds) && q.kinds.length ? q.kinds.filter((k): k is EngagementKind => k === 'post' || k === 'comment') : ['post', 'comment']
  const all = targetViews(db).map(toItem).filter((i) => (!s.userId || i.userId === s.userId) && (!s.projectId || i.projectId === s.projectId)
    && (!s.platforms.length || s.platforms.includes(i.platform)) && kinds.includes(i.kind))
  const inRange = (from: number, to: number) => (i: EngagementItem): boolean => i.publishedAt >= from && i.publishedAt < to
  const items = all.filter(inRange(s.from, s.to))
  const span = s.to - s.from
  const tracked = items.filter((i) => i.state !== 'untrackable')
  const available = { likes: false, replies: false, shares: false, views: false }
  for (const i of all) for (const k of METRICS) if (i[k] !== null) available[k] = true
  const snaps = snapshotsOf(db, all.filter((i) => i.state !== 'untrackable').map((i) => i.id), s.to)
  return {
    ok: true,
    value: {
      from: s.from, to: s.to, generatedAt: now,
      totals: sumTotals(tracked),
      previous: sumTotals(all.filter(inRange(s.from - span, s.from)).filter((i) => i.state !== 'untrackable')),
      byPlatform: groups(tracked, (i) => i.platform, (k) => PLATFORM_LABEL[k as keyof typeof PLATFORM_LABEL], s.platforms.length ? s.platforms : PLATFORMS),
      byProject: groups(tracked, (i) => i.projectId || '', (_k, i) => i?.projectName || 'No project'),
      byKind: groups(tracked, (i) => i.kind, (k) => (k === 'post' ? 'Posts' : 'Comments'), kinds),
      days: dailyGains(snaps, s.from, s.to, available),
      items: [...items].sort((a, b) => engagementOf(b) - engagementOf(a) || (b.views ?? 0) - (a.views ?? 0) || b.publishedAt - a.publishedAt).slice(0, ITEM_LIMIT),
      untrackable: items.length - tracked.length,
      limits,
    },
  }
}

// One item with its readings, if this person may see it.
export function analyticsItem(db: DB, viewer: PublicUser, id: string): Result<{ item: EngagementItem; snapshots: EngagementSnapshot[] }> {
  const v = targetViews(db).find((t) => t.id === id)
  if (!v || (viewer.role !== 'admin' && v.user_id !== viewer.id)) return { ok: false, error: 'That item does not exist or is not yours.' }
  return { ok: true, value: { item: toItem(v), snapshots: snapshotsOf(db, [id], Number.MAX_SAFE_INTEGER).get(id) || [] } }
}
