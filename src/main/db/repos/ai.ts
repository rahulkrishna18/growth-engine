// AI suggestions (every version) and AI usage.
import { randomUUID } from 'node:crypto'
import type { AiUsageWindow, Angle, FitStrength, Platform, PromotionRequest, PromotionType, ReplySuggestion } from '@shared/types'
import { fromJson, stmt, toJson, type DB } from '../database'

export interface SuggestionRow {
  id: string; kind: string; post_id: string | null; project_id: string | null; user_id: string | null; platform: string | null; model: string
  summary: string | null; why_post: string | null; fit_strength: string | null; relevance_score: number | null; responding_to: string | null
  comment: string | null; why_comment: string | null; watch_out: string | null; promotion_type: string | null; requested_promotion: string | null
  product_fit: string | null; angle: string | null; post_title: string | null; post_body: string | null; claims_to_check: string | null; brief: string | null
  input_tokens: number; output_tokens: number; cache_read_tokens: number; cache_write_tokens: number; created_at: number
}
export interface Tokens { input: number; output: number; cacheRead: number; cacheWrite: number }

export function insertSuggestion(db: DB, s: Partial<SuggestionRow> & { kind: SuggestionRow['kind']; model: string }, tokens: Tokens, now = Date.now()): string {
  const id = randomUUID()
  stmt(db, `INSERT INTO ai_suggestions (id, kind, post_id, project_id, user_id, platform, model, summary, why_post, fit_strength, relevance_score, responding_to,
    comment, why_comment, watch_out, promotion_type, requested_promotion, product_fit, angle, post_title, post_body, claims_to_check, brief,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    id, s.kind, s.post_id ?? null, s.project_id ?? null, s.user_id ?? null, s.platform ?? null, s.model, s.summary ?? null, s.why_post ?? null,
    s.fit_strength ?? null, s.relevance_score ?? null, s.responding_to ?? null, s.comment ?? null, s.why_comment ?? null, s.watch_out ?? null,
    s.promotion_type ?? null, s.requested_promotion ?? null, s.product_fit ?? null, s.angle ?? null, s.post_title ?? null, s.post_body ?? null,
    s.claims_to_check ?? null, s.brief ?? null, tokens.input, tokens.output, tokens.cacheRead, tokens.cacheWrite, now)
  return id
}
export function getSuggestion(db: DB, id: string): SuggestionRow | undefined {
  return stmt(db, 'SELECT * FROM ai_suggestions WHERE id = ?').get(id) as SuggestionRow | undefined
}

// A reply suggestion as the UI shows it. "Why this post?" and the summary come
// from the post's analysis, so they stay when the reply is regenerated.
function toSuggestion(r: SuggestionRow, analysis: SuggestionRow | undefined, version: number, versions: number): ReplySuggestion {
  const a = analysis || r
  return {
    id: r.id, kind: r.kind as ReplySuggestion['kind'], createdAt: r.created_at, model: r.model,
    summary: a.summary || '', whyPost: a.why_post || '', fitStrength: (a.fit_strength as FitStrength) || 'moderate', relevanceScore: a.relevance_score ?? 0,
    respondingTo: r.responding_to || a.responding_to || '', comment: r.comment || '', whyComment: r.why_comment || '', watchOut: r.watch_out || '',
    promotionType: (r.promotion_type as PromotionType) || 'non_promotional', requestedPromotion: (r.requested_promotion as PromotionRequest) || 'auto',
    productFit: (r.product_fit as ReplySuggestion['productFit']) || 'none', angle: (r.angle as Angle) || 'answer', version, versions,
  }
}

// Every version for a post, oldest first.
export function suggestionVersions(db: DB, postId: string): ReplySuggestion[] {
  const rows = stmt(db, "SELECT * FROM ai_suggestions WHERE post_id = ? AND kind IN ('analysis', 'regenerate') ORDER BY created_at, rowid").all(postId) as SuggestionRow[]
  const analysis = [...rows].reverse().find((r) => r.kind === 'analysis')
  return rows.map((r, i) => toSuggestion(r, analysis, i + 1, rows.length))
}

// The latest version for each of these posts.
export function latestSuggestions(db: DB, postIds: string[]): Map<string, ReplySuggestion> {
  const out = new Map<string, ReplySuggestion>()
  if (!postIds.length) return out
  const rows = db.prepare(`SELECT * FROM ai_suggestions WHERE post_id IN (${postIds.map(() => '?').join(', ')}) AND kind IN ('analysis', 'regenerate') ORDER BY created_at, rowid`).all(...postIds) as SuggestionRow[]
  const byPost = new Map<string, SuggestionRow[]>()
  for (const r of rows) byPost.set(r.post_id!, [...(byPost.get(r.post_id!) || []), r])
  for (const [postId, list] of byPost) {
    const analysis = [...list].reverse().find((r) => r.kind === 'analysis')
    out.set(postId, toSuggestion(list[list.length - 1], analysis, list.length, list.length))
  }
  return out
}

export const claimsOf = (r: SuggestionRow): string[] => fromJson<string[]>(r.claims_to_check, [])
export const claimsJson = (claims: string[]): string => toJson(claims) ?? '[]'

// Replies the team posted recently in this project, so new ones do not repeat their openings.
export function recentPostedComments(db: DB, projectId: string, limit = 10): string[] {
  return (stmt(db, "SELECT text FROM comments WHERE project_id = ? AND status = 'posted' ORDER BY created_at DESC LIMIT ?").all(projectId, limit) as { text: string }[]).map((r) => r.text)
}

// ---- usage ----
export function insertUsage(db: DB, u: { userId: string | null; projectId: string | null; kind: string; model: string; tokens: Tokens; ok: boolean; note?: string }, now = Date.now()): void {
  stmt(db, `INSERT INTO ai_usage (user_id, project_id, kind, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, ok, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(u.userId, u.projectId, u.kind, u.model, u.tokens.input, u.tokens.output, u.tokens.cacheRead, u.tokens.cacheWrite, u.ok ? 1 : 0, u.note ?? null, now)
}
export function callsSince(db: DB, since: number, userId?: string): number {
  return ((userId
    ? stmt(db, 'SELECT COUNT(*) AS n FROM ai_usage WHERE created_at >= ? AND user_id = ?').get(since, userId)
    : stmt(db, 'SELECT COUNT(*) AS n FROM ai_usage WHERE created_at >= ?').get(since)) as { n: number }).n
}
export function usageSince(db: DB, since: number): AiUsageWindow {
  const r = stmt(db, `SELECT COUNT(*) AS calls, COALESCE(SUM(ok = 0), 0) AS failures, COALESCE(SUM(input_tokens), 0) AS i, COALESCE(SUM(output_tokens), 0) AS o,
    COALESCE(SUM(cache_read_tokens), 0) AS c FROM ai_usage WHERE created_at >= ?`).get(since) as { calls: number; failures: number; i: number; o: number; c: number }
  return { calls: r.calls, failures: r.failures, inputTokens: r.i, outputTokens: r.o, cacheReadTokens: r.c }
}
