// News for a project (T05), the parts with no network or AI: the Google News
// search address for a topic, reading its RSS feed, the "covered by N
// outlets" count, one key per story, and cleaning news topics.

export const NEWS_TOPICS_MAX = 5
export const NEWS_PER_TOPIC = 20          // newest kept from each topic's feed
export const NEWS_RANKED = 30             // sent to the AI ranking per refresh
export const NEWS_MIN_RELEVANCE = 40      // the main list; the rest are "less relevant"
export const NEWS_DAYS = 7
const GOOGLE_NEWS = 'https://news.google.com'

export interface FeedItem { title: string; outlet: string; link: string; publishedAt: number | null; coverage: number }

// Google News search for one topic over the last 7 days, English, without the
// project's leave-out words. exact: the topic as a phrase; otherwise all of its
// words anywhere (the second try for a topic the phrase finds nothing for).
// base: a test server in development only.
export function newsSearchUrl(topic: string, leaveOut: string[] = [], base = GOOGLE_NEWS, exact = true): string {
  const words = topic.replace(/["]/g, '').trim()
  const quoted = exact ? `"${words}"` : words
  const minus = leaveOut.map((w) => w.trim()).filter((w) => w && !/["]/.test(w)).slice(0, 10).map((w) => (/\s/.test(w) ? `-"${w}"` : `-${w}`))
  const q = [quoted, ...minus, `when:${NEWS_DAYS}d`].join(' ')
  return `${base.replace(/\/+$/, '')}/rss/search?${new URLSearchParams({ q, hl: 'en-US', gl: 'US', ceid: 'US:en' })}`
}

const decode = (s: string): string => s
  .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
  .replace(/&(lt|gt|amp|quot|apos|#39|#\d+|#x[0-9a-f]+|nbsp);/gi, (_m, e: string) => {
    const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'", '#39': "'", nbsp: ' ' }
    if (named[e.toLowerCase()]) return named[e.toLowerCase()]
    const code = /^#x/i.test(e) ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
    return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
  })
const tag = (xml: string, name: string): string => decode((new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)</${name}>`, 'i').exec(xml) || [])[1] || '').trim()

// The items of a Google News RSS feed. Its titles end with " - Outlet"; its
// description lists the related coverage (one <li> per outlet).
export function parseNewsFeed(xml: string): FeedItem[] {
  const out: FeedItem[] = []
  for (const m of String(xml || '').matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)) {
    const item = m[1]
    const outlet = tag(item, 'source')
    let title = tag(item, 'title').replace(/\s+/g, ' ')
    if (outlet && title.endsWith(` - ${outlet}`)) title = title.slice(0, -(outlet.length + 3)).trim()
    const link = tag(item, 'link')
    if (!title || !/^https?:\/\//.test(link)) continue
    const at = Date.parse(tag(item, 'pubDate'))
    const description = tag(item, 'description')
    const coverage = Math.max(1, (description.match(/<li\b/gi) || []).length)
    out.push({ title, outlet, link, publishedAt: Number.isFinite(at) ? at : null, coverage })
  }
  return out
}

// One key per story, whichever outlet or topic it came from.
export function storyKey(title: string): string {
  return title.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().split(' ').slice(0, 14).join(' ')
}

// Headlines in English (Google sometimes mixes in other languages).
export function englishHeadline(title: string): boolean {
  const letters = title.match(/\p{L}/gu) || []
  return letters.length >= 8 && letters.filter((c) => /[A-Za-z]/.test(c)).length / letters.length >= 0.9
}

// News topics: short phrases, no duplicates, at most five; leaveOut drops the current ones (Suggest again).
export function cleanTopics(value: unknown, leaveOut: string[] = []): string[] {
  const out: string[] = []
  const known = new Set(leaveOut.map((t) => t.toLowerCase()))
  for (const raw of Array.isArray(value) ? value : []) {
    const t = String((raw && typeof raw === 'object' ? (raw as { topic?: unknown }).topic : raw) ?? '').replace(/["“”]/g, '').replace(/\s+/g, ' ').trim()
    if (t.length < 2 || t.length > 60 || t.split(' ').length > 6) continue
    if (!known.has(t.toLowerCase()) && !out.some((x) => x.toLowerCase() === t.toLowerCase())) out.push(t)
  }
  return out.slice(0, NEWS_TOPICS_MAX)
}

// A post from news carries no link: a Google News link the AI still wrote is taken out.
export function withoutNewsLinks(text: string): string {
  return String(text || '').replace(/[ \t]*\(?https?:\/\/news\.google\.com\/\S*/gi, '').replace(/[ \t]+$/gm, '')
}
