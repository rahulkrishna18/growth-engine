// Cleaning of posts as discovery returns them (browser.js output), shared by
// the main process (stored inbox) and the UI (quick search). Pure functions.
//
// Verified on real results (2026-10-08): every LinkedIn card body starts with
// LinkedIn's own header ("Feed post", author, "• 3rd+", headline, "16h •",
// "Follow"), ends with its footer (attachment text, "… more", counts printed
// twice, "Like / Comment / Repost / Send"), and `title` repeats the whole
// card on one line. That is what showed each post twice.
import type { EngagementCounts, LeftOut, Platform } from './types'

export interface RawFoundPost {
  platform: Platform
  url: string
  title: string
  body: string
  author: string
  headline: string
  community: string
  postedAt: string          // ISO, or ''
  relativeTime: string      // e.g. "16h" (LinkedIn)
  query: string
  counts?: { likes?: number | null; replies?: number | null; reposts?: number | null; views?: number | null } | null
  fullText?: boolean        // body is the post's whole text, not a search snippet (Reddit's classic search page)
}
export interface CleanPost {
  externalId: string
  url: string
  title: string
  body: string
  author: string
  authorHeadline: string
  community: string
  postedAt?: number
  postedAtApprox: boolean
  relativeTime: string
  counts: EngagementCounts
  query: string
}

const UNKNOWN: EngagementCounts = { likes: null, comments: null, shares: null, views: null }

// "1,234" → 1234, "1.2K" → 1200, "3M" → 3000000. Anything else → null.
export function parseCount(text: string | number | null | undefined): number | null {
  if (typeof text === 'number') return Number.isFinite(text) && text >= 0 ? Math.round(text) : null
  const m = /^\s*(\d[\d,]*(?:\.\d+)?)\s*([KkMm])?\s*$/.exec(String(text ?? ''))
  if (!m) return null
  const n = Number(m[1].replace(/,/g, ''))
  if (!Number.isFinite(n)) return null
  return Math.round(n * (m[2] ? (/k/i.test(m[2]) ? 1_000 : 1_000_000) : 1))
}

// "16h" → ms; minutes are "m", months "mo"; "now" → 0.
const UNIT_MS: Record<string, number> = { s: 1_000, m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000, mo: 2_592_000_000, y: 31_536_000_000, yr: 31_536_000_000 }
export function relativeToMs(rel: string): number | null {
  const t = String(rel || '').trim().toLowerCase()
  if (t === 'now' || t === 'just now') return 0
  const m = /^(\d+)\s*(mo|yr|y|w|d|h|m|s)\b/.exec(t)
  return m ? Number(m[1]) * UNIT_MS[m[2]] : null
}

// ---- links: one stable key per post ----
export function canonicalPost(platform: Platform, url: string): { externalId: string; url: string } {
  let u: URL
  try { u = new URL(String(url).trim()) } catch { return { externalId: String(url).trim(), url: String(url).trim() } }
  const path = decodeURIComponent(u.pathname)
  if (platform === 'linkedin') {
    const urn = /urn:li:(activity|share|ugcPost):(\d+)/.exec(path) || /urn:li:(activity|share|ugcPost):(\d+)/.exec(decodeURIComponent(u.search))
    if (urn) return { externalId: `li:${urn[1]}:${urn[2]}`, url: `https://www.linkedin.com/feed/update/urn:li:${urn[1]}:${urn[2]}/` }
    const slug = /-(activity|share|ugcPost)-(\d{10,})-/.exec(path)
    if (slug) return { externalId: `li:${slug[1]}:${slug[2]}`, url: `https://www.linkedin.com/feed/update/urn:li:${slug[1]}:${slug[2]}/` }
  }
  if (platform === 'x') {
    const m = /^\/([^/]+)\/status\/(\d+)/.exec(path)
    if (m) return { externalId: `x:${m[2]}`, url: `https://x.com/${m[1]}/status/${m[2]}` }
  }
  if (platform === 'reddit') {
    const m = /^(?:\/r\/([^/]+))?\/comments\/([a-z0-9]+)/i.exec(path)
    if (m) return { externalId: `t3_${m[2].toLowerCase()}`, url: m[1] ? `https://www.reddit.com/r/${m[1]}/comments/${m[2].toLowerCase()}/` : `https://www.reddit.com/comments/${m[2].toLowerCase()}/` }
  }
  const clean = `${u.protocol}//${u.hostname.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`
  return { externalId: clean, url: clean }
}

// ---- LinkedIn ----
const LI_FOLLOW = /^(\+\s*)?(follow|following|connect|subscribe|view my (newsletter|blog|services|portfolio)|visit my website|book an appointment)$/i
const LI_TIME = /^(\d+\s*(?:mo|yr|y|w|d|h|m|s))\b[^\n]*•/i
const LI_ACTION = /^(like|comment|repost|send|share|celebrate|support|love|insightful|funny|reply)$/i
const LI_COUNT_LABEL = /^(\d[\d,.]*\s*[KkMm]?)\s+(reactions?|likes?|comments?|reposts?|shares?|impressions?|views?)$/i
const LI_BARE_NUMBER = /^\d[\d,.]*\s*[KkMm]?$/
const LI_OTHERS = /^.{1,80}\s+and\s+(\d[\d,.]*)\s+others?$/i
const LI_MORE = /^(…|\.\.\.)?\s*(see\s+)?(more|less)$|^…\s*see more$|^(see|show) translation$/i

export function cleanLinkedIn(raw: string): { body: string; counts: EngagementCounts; relativeTime: string } {
  const lines = String(raw || '').replace(/ /g, ' ').replace(/\r/g, '').split('\n')
  // LinkedIn ends its icon-only footer with a zero-width line (Nov 2026).
  const iconFooter = /^[\u200b-\u200d\ufeff]+$/.test(lines.filter((l) => l.trim()).pop()?.trim() || '')
  for (let i = 0; i < lines.length; i += 1) lines[i] = lines[i].replace(/[\u200b-\u200d\ufeff]/g, '')
  // Header: up to the "Follow"-type button, else up to the "16h •" line.
  let start = 0
  let relativeTime = ''
  const headerEnd = Math.min(lines.length, 30)
  const timeIndex = lines.slice(0, headerEnd).findIndex((l) => LI_TIME.test(l.trim()))
  if (timeIndex >= 0) relativeTime = (LI_TIME.exec(lines[timeIndex].trim())?.[1] || '').replace(/\s+/g, '')
  const followIndex = lines.slice(0, headerEnd).findIndex((l, i) => LI_FOLLOW.test(l.trim()) && (timeIndex < 0 || i >= timeIndex))
  if (followIndex >= 0) start = followIndex + 1
  else if (timeIndex >= 0) start = timeIndex + 1
  else if (/^feed post$/i.test(lines[0]?.trim() || '')) start = 1

  // Footer: action buttons, counts (printed twice), "X and N others", "… more".
  let end = lines.length
  const counts: EngagementCounts = { ...UNKNOWN }
  let inFooter = false // a bare number is a count only next to LinkedIn's footer, never in the post itself
  while (end > start) {
    const l = lines[end - 1].trim()
    if (!l || LI_MORE.test(l) || (inFooter && LI_BARE_NUMBER.test(l))) { end -= 1; continue }
    if (LI_ACTION.test(l)) { inFooter = true; end -= 1; continue }
    const label = LI_COUNT_LABEL.exec(l)
    if (label) {
      const n = parseCount(label[1])
      const kind = label[2].toLowerCase()
      if (/^(reaction|like)/.test(kind)) counts.likes ??= n
      else if (/^comment/.test(kind)) counts.comments ??= n
      else if (/^(repost|share)/.test(kind)) counts.shares ??= n
      else if (/^(impression|view)/.test(kind)) counts.views ??= n
      inFooter = true; end -= 1; continue
    }
    const others = LI_OTHERS.exec(l)
    if (others) { const n = parseCount(others[1]); if (counts.likes === null && n !== null) counts.likes = n + 1; inFooter = true; end -= 1; continue }
    break
  }
  // LinkedIn's footer without words (Nov 2026): the reactions, comments and
  // reposts as bare numbers beside icons, in that order, each shown only when
  // above zero, then the zero-width line. Three numbers are all three; with
  // fewer, only the first is known for sure (reactions), the rest stay unknown.
  // Without that line a number at the end is the post's own text.
  if (!inFooter && iconFooter) {
    let n = 0
    while (n < 3 && end - n > start + 1 && LI_BARE_NUMBER.test(lines[end - 1 - n].trim())) n += 1
    if (n) {
      const values = lines.slice(end - n, end).map((l) => parseCount(l.trim()))
      counts.likes = values[0]
      if (n === 3) { counts.comments = values[1]; counts.shares = values[2] }
      end -= n
    }
  }
  const body = lines.slice(start, end)
    .filter((l) => !LI_MORE.test(l.trim()))
    .join('\n').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { body, counts, relativeTime }
}

// ---- Reddit ----
const RD_META = /^(\d[\d,.]*\s*[KkMm]?)\s+(?:votes?|upvotes?|points?)\s*[·•]\s*(\d[\d,.]*\s*[KkMm]?)\s+comments?$/i
const squash = (s: string): string => s.toLowerCase().replace(/\s+/g, ' ').trim()
export function cleanReddit(title: string, raw: string): { body: string; counts: EngagementCounts } {
  const lines = String(raw || '').replace(/\r/g, '').split('\n')
  const counts: EngagementCounts = { ...UNKNOWN }
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  const meta = RD_META.exec(lines[lines.length - 1]?.trim() || '')
  if (meta) { counts.likes = parseCount(meta[1]); counts.comments = parseCount(meta[2]); lines.pop() }
  const firstContent = lines.findIndex((l) => l.trim())
  if (firstContent >= 0 && title && squash(lines[firstContent]) === squash(title)) lines.splice(firstContent, 1)
  return { body: lines.join('\n').replace(/\n{3,}/g, '\n\n').trim(), counts }
}

// ---- all platforms ----
export function normalizeFoundPost(raw: RawFoundPost, fetchedAt: number): CleanPost {
  const { externalId, url } = canonicalPost(raw.platform, raw.url)
  let title = String(raw.title || '').trim()
  let body = String(raw.body || '')
  let counts: EngagementCounts = { ...UNKNOWN }
  let relativeTime = String(raw.relativeTime || '')
  if (raw.platform === 'linkedin') {
    const c = cleanLinkedIn(body)
    body = c.body; counts = c.counts; relativeTime = relativeTime || c.relativeTime
    title = '' // browser.js puts the whole card here; it is not a title
  } else if (raw.platform === 'reddit') {
    const c = cleanReddit(title, body)
    body = c.body; counts = c.counts
    // The classic search page reads the counts beside the post (browser.js).
    if (raw.counts) counts = { ...counts, likes: parseCount(raw.counts.likes ?? null) ?? counts.likes, comments: parseCount(raw.counts.replies ?? null) ?? counts.comments }
  } else {
    body = body.trim()
    const x = raw.counts || {}
    counts = { likes: parseCount(x.likes ?? null), comments: parseCount(x.replies ?? null), shares: parseCount(x.reposts ?? null), views: parseCount(x.views ?? null) }
  }
  const exact = raw.postedAt ? Date.parse(raw.postedAt) : NaN
  const rel = relativeToMs(relativeTime)
  const post: CleanPost = {
    externalId, url, title, body, author: String(raw.author || '').trim(), authorHeadline: String(raw.headline || '').trim(),
    community: String(raw.community || '').trim(), postedAtApprox: false, relativeTime, counts, query: String(raw.query || ''),
  }
  if (Number.isFinite(exact)) post.postedAt = exact
  else if (rel !== null) { post.postedAt = fetchedAt - rel; post.postedAtApprox = true }
  return post
}

// Text used to spot the same post under a different link (hashed by the caller).
export function contentKey(p: Pick<CleanPost, 'title' | 'body' | 'externalId'>): string {
  const text = `${p.title} ${p.body}`.toLowerCase().replace(/https?:\/\/\S+/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  return text.length >= 20 ? text.slice(0, 2000) : `id:${p.externalId}`
}

// Which configured keywords a post matched, per group (for "why this post").
export function keywordMatches(text: string, groups: string[][], contains: (text: string, keyword: string) => boolean): string[][] {
  return groups.map((g) => g.filter((k) => contains(text, k)))
}

// The worker's reasons ("Missing required keyword match from group 2.",
// "Matches excluded keyword …") as counts per keyword box.
export interface Eligibility { found: number; kept: number; reasons: Record<string, number> }
export function leftOut(e: Eligibility): LeftOut {
  const out: LeftOut = { total: 0, byBox: [], excluded: 0, other: 0 }
  for (const [reason, n] of Object.entries(e.reasons || {})) {
    out.total += n
    const box = /group (\d+)/.exec(reason)
    if (box) { const i = Number(box[1]) - 1; out.byBox[i] = (out.byBox[i] || 0) + n }
    else if (/excluded keyword/i.test(reason)) out.excluded += n
    else out.other += n
  }
  out.byBox = Array.from({ length: out.byBox.length }, (_, i) => out.byBox[i] || 0)
  return out
}
