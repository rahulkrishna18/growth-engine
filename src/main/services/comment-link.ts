// A link to our own comment, pasted when a reply posted by hand is marked
// replied: the comment's ID on the platform, so analytics tracks it straight
// away, whatever its text (no lookup by text). IDs as the collectors use them:
// x:<id> · t1_<id> · urn:li:comment:(activity|ugcPost:<post>,<comment>).
import { PLATFORM_LABEL, type Platform, type Result } from '@shared/types'

export function commentFromLink(platform: Platform, postUrl: string, link: string): Result<{ id: string; url: string }> {
  const bad = (why = `That isn't a link to a comment on ${PLATFORM_LABEL[platform]}.`): Result<{ id: string; url: string }> => ({ ok: false, error: why })
  let u: URL
  try { u = new URL(String(link || '').trim()) } catch { return bad() }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return bad()
  const host = u.hostname.replace(/^(www|mobile|old|new)\./, '')

  if (platform === 'x') {
    if (host !== 'x.com' && host !== 'twitter.com') return bad()
    const m = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/.exec(u.pathname)
    if (!m) return bad()
    if (m[2] === (/\/status\/(\d+)/.exec(postUrl) || [])[1]) return bad('That is the post itself. Open your reply and copy its link.')
    return { ok: true, value: { id: `x:${m[2]}`, url: `https://x.com/${m[1]}/status/${m[2]}` } }
  }

  if (platform === 'reddit') {
    if (host !== 'reddit.com') return bad()
    // /r/<sub>/comments/<post>/<slug or "comment" or "_">/<comment>/
    const m = /\/comments\/([a-z0-9]+)\/[^/]+\/([a-z0-9]+)\/?$/i.exec(u.pathname)
    if (!m) return bad()
    const post = (/\/comments\/([a-z0-9]+)/i.exec(postUrl) || [])[1]
    if (post && post.toLowerCase() !== m[1].toLowerCase()) return bad('That comment is on another Reddit post.')
    return { ok: true, value: { id: `t1_${m[2].toLowerCase()}`, url: `https://www.reddit.com${u.pathname.replace(/\/?$/, '/')}` } }
  }

  if (host !== 'linkedin.com') return bad()
  // "Copy link to comment": ?commentUrn=urn:li:comment:(activity:<post>,<comment>);
  // some links only have dashCommentUrn=urn:li:fsd_comment:(<comment>,urn:li:activity:<post>).
  const plain = /^urn:li:comment:\((activity|ugcPost):(\d+),(\d+)\)$/.exec(u.searchParams.get('commentUrn') || '')
  const dash = /^urn:li:fsd_comment:\((\d+),urn:li:(activity|ugcPost):(\d+)\)$/.exec(u.searchParams.get('dashCommentUrn') || '')
  const c = plain ? { type: plain[1], post: plain[2], comment: plain[3] } : dash ? { type: dash[2], post: dash[3], comment: dash[1] } : null
  if (!c) return bad('Use "Copy link to comment" in the ··· menu of your comment on LinkedIn.')
  // Only comparable when the post link uses the same kind of ID (activity and ugcPost numbers differ).
  const post = new RegExp(`${c.type}[:-](\\d+)`).exec(postUrl)
  if (post && post[1] !== c.post) return bad('That comment is on another LinkedIn post.')
  const urn = `urn:li:comment:(${c.type}:${c.post},${c.comment})`
  return { ok: true, value: { id: urn, url: `https://www.linkedin.com/feed/update/urn:li:${c.type}:${c.post}/?commentUrn=${encodeURIComponent(urn)}` } }
}

// A link to our own LinkedIn or X post, pasted when a post published by hand
// is marked posted: its standard address, so analytics can track it
// (postExternalId reads the post's ID from it).
export function postFromLink(platform: Platform, link: string): Result<string> {
  const bad = (why = `That isn't a link to a post on ${PLATFORM_LABEL[platform]}.`): Result<string> => ({ ok: false, error: why })
  let u: URL
  try { u = new URL(String(link || '').trim()) } catch { return bad() }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return bad()
  const host = u.hostname.replace(/^(www|mobile)\./, '')
  if (platform === 'x') {
    if (host !== 'x.com' && host !== 'twitter.com') return bad()
    const m = /^\/([A-Za-z0-9_]{1,15})\/status\/(\d+)/.exec(u.pathname)
    return m ? { ok: true, value: `https://x.com/${m[1]}/status/${m[2]}` } : bad()
  }
  if (platform !== 'linkedin' || host !== 'linkedin.com') return bad()
  // /feed/update/urn:li:activity:<id>/ or /posts/<slug>-activity-<id>-xxxx (also ugcPost, share)
  const m = /urn:li:(activity|ugcPost|share):(\d+)/.exec(decodeURIComponent(u.pathname)) || /-(activity|ugcPost|share)-(\d+)/.exec(u.pathname)
  return m ? { ok: true, value: `https://www.linkedin.com/feed/update/urn:li:${m[1]}:${m[2]}/` } : bad('Use "Copy link to post" in the ··· menu of your post on LinkedIn.')
}

// Short links ("Share" on the apps gives these): lnkd.in/…, reddit.com/r/<sub>/s/…,
// redd.it/…, t.co/… They are followed (redirects only, at most 3, nothing
// else is read) to the full link, which the checks above then read.
export const isShortLink = (link: string): boolean => {
  try {
    const u = new URL(String(link || '').trim())
    const host = u.hostname.replace(/^(www|old|new)\./, '')
    return host === 'lnkd.in' || host === 'redd.it' || host === 't.co' || (host === 'reddit.com' && /^\/r\/[^/]+\/s\/[^/]+/.test(u.pathname))
  } catch { return false }
}

export async function expandLink(link: string, fetcher: typeof fetch = fetch): Promise<string> {
  let url = String(link || '').trim()
  for (let i = 0; i < 3 && isShortLink(url); i++) {
    try {
      const r = await fetcher(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130 Safari/537.36' } })
      const next = r.headers.get('location')
      if (!next) break
      url = new URL(next, url).toString()
    } catch { break }
  }
  return url
}
