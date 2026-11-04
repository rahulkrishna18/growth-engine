// Reading a product website for AI project setup: which address may be
// opened, which of its pages are worth reading, and the text that is kept.
// No Electron here (site-reader.ts opens the pages), so it is unit-tested.
import { isIP } from 'node:net'
import type { Result } from '@shared/types'

export const MAX_PAGES = 8              // the home page and up to 7 more
export const HOME_CHARS = 14_000
export const PAGE_CHARS = 8_000
export const TOTAL_CHARS = 45_000

// ---- addresses ----
// Private, loopback, link-local and other non-public addresses (IPv4, IPv6
// and IPv4-mapped IPv6): a website on the person's own network is not read.
export function isPrivateAddress(ip: string): boolean {
  const addr = ip.replace(/^\[|\]$/g, '').toLowerCase()
  const kind = isIP(addr)
  if (kind === 4) {
    const [a, b] = addr.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || (a === 192 && b === 0) || (a === 198 && (b === 18 || b === 19))
  }
  if (kind === 6) {
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(addr)
    if (mapped) return isPrivateAddress(mapped[1])
    const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(addr) // the same, as URLs write it
    if (hex) { const [hi, lo] = [parseInt(hex[1], 16), parseInt(hex[2], 16)]; return isPrivateAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`) }
    return addr === '::' || addr === '::1' || /^f[cd]/.test(addr) || /^fe[89ab]/.test(addr) || /^ff/.test(addr)
  }
  return false
}
export const isLoopback = (host: string): boolean => {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase()
  return h === 'localhost' || h === '::1' || /^127\./.test(h)
}

// Host names that never belong to a public website.
export function isBlockedHost(host: string, allowLoopback = false): boolean {
  const h = host.replace(/^\[|\]$/g, '').toLowerCase().replace(/\.$/, '')
  if (!h) return true
  if (allowLoopback && isLoopback(h)) return false
  if (isIP(h)) return isPrivateAddress(h)
  return h === 'localhost' || !h.includes('.') || /\.(localhost|local|internal|lan|home|corp|intranet)$/.test(h)
}

// What the person typed, as an address to open: https:// when no scheme is
// given; web addresses only; no user name or password in it.
export function normalizeSiteUrl(raw: string, allowLoopback = false): Result<URL> {
  const text = String(raw ?? '').trim()
  if (!text) return { ok: false, error: 'Enter the product website, for example https://example.com.' }
  let url: URL
  try { url = new URL(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`) } catch { return { ok: false, error: 'That does not look like a website address.' } }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return { ok: false, error: 'Only website addresses (http or https) can be read.' }
  if (url.username || url.password) return { ok: false, error: 'Leave the user name and password out of the address.' }
  if (isBlockedHost(url.hostname, allowLoopback)) return { ok: false, error: 'That address is not a public website, so it is not read.' }
  url.hash = ''
  return { ok: true, value: url }
}

// ---- which pages ----
export interface PageLink { href: string; text: string }
const siteHost = (h: string): string => h.toLowerCase().replace(/^www\./, '')
// Pages that describe the product, scored; pages that never do, left out.
const WANTED: [RegExp, number][] = [
  [/feature|capabilit|how-it-works|product|platform|overview|tour/, 6],
  [/use-?case|solution|industr|(^|\/)for-|teams?|who-we-serve|benefit|why/, 5],
  [/pricing|plans?/, 4],
  [/about|company|mission|story/, 3],
  [/customer|case-stud|testimonial|success/, 3],
  [/integration|faq|security|compare/, 2],
]
const SKIP = /(^|\/)(log-?in|sign-?in|sign-?up|register|account|cart|checkout|privacy|terms|legal|cookies?|gdpr|imprint|impressum|careers?|jobs|press|status|docs?|api|developers?|help|support|search|tag|tags|category|author|feed|rss|wp-|cdn-cgi)(\/|$)/
const FILE = /\.(pdf|png|jpe?g|gif|svg|webp|zip|dmg|exe|mp4|mov|mp3|xml|json|txt|csv)$/i
const BLOG = /(^|\/)(blog|news|articles?|posts?|resources|events?|webinars?|podcasts?|changelog|release-?notes|updates|whats-new)(\/|$)/

export function pickPages(home: URL, links: PageLink[], max = MAX_PAGES - 1): string[] {
  const scored = new Map<string, { href: string; score: number }>() // by site and path: www. or a trailing slash is the same page
  const homeKey = siteHost(home.hostname) + home.pathname.replace(/\/+$/, '')
  for (const link of links) {
    let url: URL
    try { url = new URL(link.href, home) } catch { continue }
    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || siteHost(url.hostname) !== siteHost(home.hostname)) continue
    const path = url.pathname.toLowerCase().replace(/\/+$/, '')
    if (!path || path === '/' || FILE.test(path) || SKIP.test(path) || BLOG.test(path)) continue
    const key = siteHost(url.hostname) + path
    if (key === homeKey) continue
    const text = link.text.toLowerCase().replace(/\s+/g, '-')
    let score = 0
    for (const [re, points] of WANTED) if (re.test(path) || re.test(text)) score = Math.max(score, points)
    if (!score) continue
    score -= Math.max(0, path.split('/').filter(Boolean).length - 1) * 2 // deeper pages are narrower
    if (score <= 0) continue
    url.hash = ''; url.search = ''
    if ((scored.get(key)?.score ?? -1) < score) scored.set(key, { href: url.href.replace(/\/+$/, ''), score })
  }
  return [...scored.values()].sort((a, b) => b.score - a.score).slice(0, max).map((p) => p.href)
}

// ---- the text kept ----
export interface SitePage { url: string; title: string; description: string; text: string }

// Whitespace tidied, and short lines already seen on an earlier page (menus,
// footers, cookie notices) dropped; each page and the whole site capped.
export function tidyPages(pages: SitePage[]): SitePage[] {
  const seen = new Set<string>()
  let total = 0
  const out: SitePage[] = []
  for (const [i, page] of pages.entries()) {
    const lines: string[] = []
    for (const raw of page.text.split('\n')) {
      const line = raw.replace(/[\t ]+/g, ' ').trim()
      if (!line) continue
      const key = line.toLowerCase()
      if (line.length < 120 && seen.has(key)) continue
      seen.add(key)
      lines.push(line)
    }
    const room = Math.min(i === 0 ? HOME_CHARS : PAGE_CHARS, TOTAL_CHARS - total)
    if (room <= 200 && i > 0) break
    const text = lines.join('\n').slice(0, room)
    total += text.length
    out.push({ url: page.url, title: page.title.replace(/\s+/g, ' ').trim().slice(0, 200), description: page.description.replace(/\s+/g, ' ').trim().slice(0, 500), text })
  }
  return out
}
