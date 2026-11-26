// AI drafts: a reply with "why this post" and "why this comment" (one call),
// new versions of a reply, and posts for Compose, in the person's own English
// writing style when they have one (style.ts), checked for copied words. Every result is a draft the
// person edits and approves; nothing here publishes anything.
import { ANGLES, type Angle, type FitStrength, type PostDraft, type PostDraftRequest, type Platform, type PromotionRequest, type PromotionType, type PublicUser, type RegenerateOptions, type ReplySuggestion, type Result } from '@shared/types'
import { db } from '../../db'
import { claimsJson, insertSuggestion, latestSuggestions, recentPostedComments, suggestionVersions } from '../../db/repos/ai'
import { getPostRow, type PostRow } from '../../db/repos/posts'
import { postEvents } from '../events'
import { log, logError } from '../logger'
import { projectFor } from '../projects'
import { withoutNewsLinks } from '../news-text'
import { copyWarning, draftStyle } from '../style'
import { AiError, runAi } from './client'
import { ANALYZE_SCHEMA, DRAFT_SCHEMA, REGENERATE_SCHEMA, analyzePrompt, draftPostPrompt, nextAngle, regeneratePrompt, systemPrompt, type PromptNews, type PromptPost } from './prompts'
import { consistentPromotion, fitToPlatform, mentionsProject, tidy } from './text'

interface ReplyOut { comment: string; whyComment: string; watchOut: string; promotionType: PromotionType; productFit: 'direct' | 'adjacent' | 'none'; angle: Angle; respondingTo: string }
interface AnalyzeOut extends ReplyOut { summary: string; whyPost: string; fitStrength: FitStrength; relevanceScore: number }
interface DraftOut { title: string; body: string; why: string; claimsToCheck: string[]; promotionType: PromotionType }

const PROMOTIONS: PromotionRequest[] = ['auto', 'none', 'subtle', 'promotional']
const failed = (e: unknown): { ok: false; error: string; code?: string } => (e instanceof AiError ? { ok: false, error: e.message, code: e.code } : { ok: false, error: String((e as Error)?.message || e) })
const asPost = (r: PostRow): PromptPost => ({ platform: r.platform as Platform, title: r.title, body: r.body, author: r.author, community: r.community })

// The post, its project, and whether this person may use them.
function load(user: PublicUser, postId: string) {
  const row = getPostRow(db(), postId)
  const project = row ? projectFor(user, row.project_id) : null
  return row && project ? { row, project } : null
}

// What the person sees must match the text: the label follows the actual
// mention, and an unwanted mention is pointed out.
function cleanReply(out: ReplyOut, platform: Platform, projectName: string, requested: PromotionRequest) {
  const comment = fitToPlatform(platform, out.comment)
  const watch = [tidy(out.watchOut)]
  if (requested === 'none' && mentionsProject(comment, projectName)) watch.push(`It mentions ${projectName} although no mention was asked for: edit that out or get a new version.`)
  watch.push(copyWarning(platform, comment))
  return {
    comment, why_comment: tidy(out.whyComment), watch_out: watch.filter(Boolean).join(' '),
    promotion_type: consistentPromotion(out.promotionType, comment, projectName), product_fit: out.productFit,
    angle: ANGLES.includes(out.angle) ? out.angle : 'answer', responding_to: tidy(out.respondingTo).slice(0, 200), requested_promotion: requested,
  }
}

export async function suggestReply(user: PublicUser, postId: string, promotion: PromotionRequest = 'auto'): Promise<Result<ReplySuggestion>> {
  const found = load(user, String(postId))
  if (!found) return { ok: false, error: 'That post does not exist or is not yours.' }
  const { row, project } = found
  const requested = PROMOTIONS.includes(promotion) ? promotion : 'auto'
  try {
    const r = await runAi<AnalyzeOut>({
      kind: 'analysis', user, projectId: project.id, effort: 'medium', schema: ANALYZE_SCHEMA,
      system: systemPrompt(project), prompt: analyzePrompt(asPost(row), requested, recentPostedComments(db(), project.id), draftStyle(row.platform as Platform)),
    })
    const d = r.data
    insertSuggestion(db(), {
      kind: 'analysis', post_id: row.id, project_id: project.id, user_id: user.id, platform: row.platform, model: r.model,
      summary: tidy(d.summary), why_post: tidy(d.whyPost), fit_strength: ['strong', 'moderate', 'weak'].includes(d.fitStrength) ? d.fitStrength : 'moderate',
      relevance_score: Math.max(0, Math.min(100, Math.round(Number(d.relevanceScore) || 0))),
      ...cleanReply(d, row.platform as Platform, project.name, requested),
    }, r.tokens)
    postEvents.emit('changed', project.id)
    return { ok: true, value: latestSuggestions(db(), [row.id]).get(row.id)! }
  } catch (e) { return failed(e) }
}

export async function regenerateReply(user: PublicUser, postId: string, options: RegenerateOptions = {}): Promise<Result<ReplySuggestion>> {
  const found = load(user, String(postId))
  if (!found) return { ok: false, error: 'That post does not exist or is not yours.' }
  const { row, project } = found
  const versions = suggestionVersions(db(), row.id)
  if (!versions.length) return suggestReply(user, row.id, options.promotion)
  const requested = options.promotion && PROMOTIONS.includes(options.promotion) ? options.promotion : versions[versions.length - 1].requestedPromotion
  const angle: Angle = options.angle && options.angle !== 'auto' && ANGLES.includes(options.angle) ? options.angle : nextAngle(versions.map((v) => v.angle), ANGLES)
  try {
    const r = await runAi<ReplyOut>({
      kind: 'regenerate', user, projectId: project.id, effort: 'medium', schema: REGENERATE_SCHEMA, system: systemPrompt(project),
      prompt: regeneratePrompt(asPost(row), requested, angle, versions.slice(-6).map((v) => ({ comment: v.comment, angle: v.angle })), recentPostedComments(db(), project.id), draftStyle(row.platform as Platform)),
    })
    insertSuggestion(db(), { kind: 'regenerate', post_id: row.id, project_id: project.id, user_id: user.id, platform: row.platform, model: r.model, ...cleanReply(r.data, row.platform as Platform, project.name, requested) }, r.tokens)
    postEvents.emit('changed', project.id)
    return { ok: true, value: latestSuggestions(db(), [row.id]).get(row.id)! }
  } catch (e) { return failed(e) }
}

export function replyVersions(user: PublicUser, postId: string): Result<ReplySuggestion[]> {
  return load(user, String(postId)) ? { ok: true, value: suggestionVersions(db(), String(postId)) } : { ok: false, error: 'That post does not exist or is not yours.' }
}

// news: the story a post reacts to (News screen, T05).
export async function draftPost(user: PublicUser, req: PostDraftRequest, news?: PromptNews): Promise<Result<PostDraft>> {
  const project = req.projectId ? projectFor(user, req.projectId) : null
  if (req.projectId && !project) return { ok: false, error: 'That project does not exist or is not yours.' }
  const brief = String(req.brief || '').trim()
  if (!brief) return { ok: false, error: 'Say what the post should be about.' }
  if (brief.length > 4000) return { ok: false, error: 'Keep the brief under 4000 characters.' }
  const platform: Platform = ['linkedin', 'reddit', 'x'].includes(req.platform) ? req.platform : 'linkedin'
  const promotion = PROMOTIONS.includes(req.promotion) ? req.promotion : 'auto'
  const length = ['short', 'medium', 'long'].includes(req.length) ? req.length : 'medium'
  try {
    const r = await runAi<DraftOut>({
      kind: 'post_draft', user, projectId: project?.id ?? null, effort: 'medium', schema: DRAFT_SCHEMA,
      system: systemPrompt(project || { name: '(no project chosen)', description: '', context: '', brandRules: '' }),
      prompt: draftPostPrompt({ platform, brief, keyPoints: req.keyPoints, link: req.link, promotion, length, style: draftStyle(platform), news: news || null }),
    })
    const d = r.data
    const raw = news ? withoutNewsLinks(d.body) : d.body
    const body = platform === 'x' ? fitToPlatform('x', raw) : tidy(raw)
    const title = platform === 'reddit' ? tidy(d.title).slice(0, 300) : ''
    const claims = (Array.isArray(d.claimsToCheck) ? d.claimsToCheck : []).map(tidy).filter(Boolean).slice(0, 12)
    const promotionType = project ? consistentPromotion(d.promotionType, `${title} ${body}`, project.name) : 'non_promotional'
    const id = insertSuggestion(db(), {
      kind: 'post_draft', project_id: project?.id ?? null, user_id: user.id, platform, model: r.model, post_title: title, post_body: body,
      why_comment: tidy(d.why), claims_to_check: claimsJson(claims), promotion_type: promotionType, requested_promotion: promotion, brief,
    }, r.tokens)
    const copied = copyWarning(platform, `${title}\n${body}`)
    return { ok: true, value: { id, platform, title, body, why: tidy(d.why), claimsToCheck: claims, promotionType, ...(copied ? { copyWarning: copied } : {}) } }
  } catch (e) { return failed(e) }
}

// Projects with "suggest replies automatically": new posts get a suggestion
// in the background after discovery, a few at a time, at most 20 per run.
const MAX_AUTO = 20
const PARALLEL = 2
export function autoSuggest(user: PublicUser, projectId: string, postIds: string[]): void {
  const queue = postIds.slice(0, MAX_AUTO)
  if (!queue.length) return
  log(`[ai] suggesting replies for ${queue.length} new posts in the background`)
  const worker = async (): Promise<void> => {
    for (let id = queue.shift(); id; id = queue.shift()) {
      const r = await suggestReply(user, id)
      if (!r.ok) {
        logError(`[ai] automatic suggestion stopped: ${r.error}`)
        if (r.code && ['AI_NOT_CONFIGURED', 'AI_LIMIT', 'AI_KEY', 'AI_MODEL'].includes(r.code)) queue.length = 0
      }
    }
  }
  Promise.all(Array.from({ length: PARALLEL }, worker)).then(() => postEvents.emit('changed', projectId))
}
