// What a writing-style read from the platform found, said plainly: nothing
// found is not "learned".
import { PLATFORM_LABEL, STYLE_MIN_SAMPLES, type StyleProfileView } from './types'

export function readMessage(v: StyleProfileView): { tone: 'ok' | 'warn'; text: string } {
  const label = PLATFORM_LABEL[v.platform]
  const r = v.lastRead
  if (r && r.found === 0) return { tone: 'warn', text: `Found no posts or comments of yours on ${label}${v.platformReadAt ? ' since the last read' : ''}, so there was nothing new to learn from. If you do post on ${label}, paste a few of your posts or comments in Settings → Your writing style instead.` }
  const found = r ? `Read ${r.found} of your ${label} posts and comments${r.added < r.found ? ` (${r.added} new)` : ''}. ` : ''
  if (v.samples < STYLE_MIN_SAMPLES) return { tone: 'warn', text: `${found}That's ${v.samples} English ones so far; at least ${STYLE_MIN_SAMPLES} are needed. Paste a few more, then click Learn again.` }
  return { tone: 'ok', text: `${found}Your style is learned from ${v.samples} English posts and comments.` }
}
