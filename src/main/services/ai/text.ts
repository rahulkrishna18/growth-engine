// Clean-up applied to everything the AI writes before anyone sees it. From
// the Growth Engine's server/claude.js (tidy) and social/drafter.js
// (fitCommentForChannel). The prompt sets the style; this is the safety net.
import type { Platform, PromotionType } from '@shared/types'

const DECORATION = /[✨✅❌⚠️\u{1F300}-\u{1FAFF}\u{1F000}-\u{1F0FF}☀-➿]/gu
export function tidy(text: unknown): string {
  return String(text || '')
    .replace(/\s*—\s*/g, ', ')
    .replace(/\s*–\s*/g, ', ')
    .replace(/\s*(?:->|-->|[→⇒⟶➡])\s*/g, ' to ') // an arrow standing in for a word
    .replace(DECORATION, '')
    .replace(/,\s*,/g, ',')
    .replace(/ {2,}/g, ' ')
    .replace(/ +([,.;:!?])/g, '$1')
    .replace(/ +\n/g, '\n')
    .trim()
}

// X counts characters, not words: keep replies within the limit, cutting at a
// sentence end where possible.
export const X_LIMIT = 270
export function fitToPlatform(platform: Platform, text: string): string {
  const t = tidy(text)
  if (platform !== 'x' || [...t].length <= X_LIMIT) return t
  const slice = [...t].slice(0, X_LIMIT).join('')
  const sentenceEnd = Math.max(slice.lastIndexOf('.'), slice.lastIndexOf('?'), slice.lastIndexOf('!'))
  if (sentenceEnd >= 120) return slice.slice(0, sentenceEnd + 1).trim()
  return `${slice.slice(0, Math.max(0, slice.lastIndexOf(' '))).trimEnd()}…`
}

// The label must match the text: a reply that names the project is at least
// a subtle mention (seen in testing: a mention labelled as subtle that was
// closer to a pitch, and labels drifting from the text).
export function mentionsProject(text: string, projectName: string): boolean {
  const name = projectName.trim()
  if (name.length < 3) return false
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
  return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, 'iu').test(text)
}
export function consistentPromotion(type: PromotionType, text: string, projectName: string): PromotionType {
  return type === 'non_promotional' && mentionsProject(text, projectName) ? 'subtle_promotion' : type
}
