// Plain helpers for T02, kept apart from the services so they can be tested
// without Electron: cleaning the AI's match scores, and turning what the AI's
// web search found into posts the app can store.
import { canonicalPost, type RawFoundPost } from '@shared/normalize'
import type { Platform } from '@shared/types'

const tidy = (s: unknown): string => String(s ?? '').replace(/\s+/g, ' ').trim()

// Scores for the posts that were sent, 0 to 100, once each. A post missing
// from the answer stays unscored and is sent again (match.ts).
export function cleanScores(items: unknown, sent: string[]): { id: string; score: number; why: string }[] {
  const wanted = new Set(sent)
  const out = new Map<string, { id: string; score: number; why: string }>()
  for (const x of Array.isArray(items) ? items : []) {
    const id = String((x as { id?: unknown })?.id ?? '')
    const score = Number((x as { score?: unknown }).score)
    if (!wanted.has(id) || out.has(id) || !Number.isFinite(score)) continue
    out.set(id, { id, score: Math.max(0, Math.min(100, Math.round(score))), why: tidy((x as { why?: unknown }).why).slice(0, 300) })
  }
  return [...out.values()]
}

// The site a link belongs to (subdomains such as old.reddit.com included).
export function platformOf(url: string): Platform | null {
  let host = ''
  try { host = new URL(url).hostname.toLowerCase() } catch { return null }
  const is = (d: string): boolean => host === d || host.endsWith(`.${d}`)
  if (is('linkedin.com')) return 'linkedin'
  if (is('reddit.com')) return 'reddit'
  if (is('x.com') || is('twitter.com')) return 'x'
  return null
}
// Reddit blocks Anthropic's crawler (the API refuses reddit.com, 16 Nov 2026), so Reddit is left to its own search.
export const WEB_DOMAINS: Record<Platform, string[]> = { linkedin: ['linkedin.com'], reddit: [], x: ['x.com', 'twitter.com'] }

// The sites named in the API's refusal "The following domains are not
// accessible to our user agent: ['reddit.com']" (none for other errors).
export function blockedSites(message: string): string[] {
  const list = /domains are not accessible to our user agent: \[([^\]]*)\]/.exec(String(message || ''))
  return list ? [...list[1].matchAll(/'([^']+)'/g)].map((m) => m[1]) : []
}

export interface WebItem { url: string; title: string; excerpt: string; author: string; community: string; postedAt: string }
export interface WebFound { posts: RawFoundPost[]; notSeen: number; notPost: number; old: number }

// What the AI listed, kept only when: its link came back from the search
// itself (never an invented one), it is a single post on one of the
// project's platforms (not a profile or page), and it is not known to be
// older than the search period.
export function webFoundPosts(items: unknown, seen: string, platforms: Platform[], now: number, days: number): WebFound {
  const out: WebFound = { posts: [], notSeen: 0, notPost: 0, old: 0 }
  const keys = new Set<string>()
  for (const raw of Array.isArray(items) ? items as Partial<WebItem>[] : []) {
    const url = String(raw?.url ?? '').trim()
    if (!url || !seen.includes(url)) { out.notSeen += 1; continue }
    const platform = platformOf(url)
    const key = platform ? canonicalPost(platform, url).externalId : ''
    if (!platform || !platforms.includes(platform) || !/^(li:|x:|t3_)/.test(key)) { out.notPost += 1; continue }
    if (keys.has(key)) continue
    const day = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.postedAt ?? '').trim()) ? Date.parse(`${String(raw.postedAt).trim()}T12:00:00Z`) : NaN
    if (Number.isFinite(day) && day < now - (days + 1) * 86_400_000) { out.old += 1; continue }
    keys.add(key)
    out.posts.push({
      platform, url, title: tidy(raw.title).slice(0, 300), body: String(raw.excerpt ?? '').trim().slice(0, 3000), author: tidy(raw.author).slice(0, 120),
      headline: '', community: tidy(raw.community).replace(/^r\//i, '').slice(0, 80),
      // A day from a search result is too rough to show as a posting time; Reddit's exact time is read by ID afterwards.
      postedAt: '', relativeTime: '', query: 'Web search (AI)',
    })
  }
  return out
}
