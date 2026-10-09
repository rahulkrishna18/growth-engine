// X engagement counts in browser.js extractXArticles. The function runs in
// the page; here it gets a minimal stand-in for X's markup (button labels as
// observed on x.com on 2026-10-08).
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { extractXArticles } = require('../../automation/vendor/browser.js') as { extractXArticles: (nodes: unknown[], q: string) => Array<Record<string, unknown>> }

// A tiny element: attributes, text, and the selectors extractXArticles uses.
class El {
  constructor(readonly attrs: Record<string, string> = {}, readonly innerText = '', readonly children: Record<string, El> = {}) {}
  getAttribute(name: string): string | null { return this.attrs[name] ?? null }
  querySelector(sel: string): El | null {
    for (const part of sel.split(',').map((s) => s.trim())) if (this.children[part]) return this.children[part]
    return null
  }
  querySelectorAll(): El[] { return [] }
  closest(): El | null { return this.children.__link || null }
}
function article(labels: Partial<Record<'reply' | 'retweet' | 'like' | 'views', string>>): El {
  const link = new El({ href: '/someone/status/1844000000000000000?s=20' })
  const time = new El({ datetime: '2026-10-08T11:11:54.000Z' }, '', { __link: link })
  const c: Record<string, El> = {
    time,
    '[data-testid="tweetText"]': new El({}, 'Our support queue doubled overnight.'),
    '[data-testid="User-Name"]': new El({}, 'Someone\n@someone'),
  }
  if (labels.reply !== undefined) c['[data-testid="reply"]'] = new El({ 'aria-label': labels.reply })
  if (labels.retweet !== undefined) c['[data-testid="retweet"]'] = new El({ 'aria-label': labels.retweet })
  if (labels.like !== undefined) c['[data-testid="like"]'] = new El({ 'aria-label': labels.like })
  if (labels.views !== undefined) c['a[href$="/analytics"]'] = new El({ 'aria-label': labels.views })
  return new El({}, '', c)
}

describe('extractXArticles counts', () => {
  it('reads exact counts, including real zeros', () => {
    const [post] = extractXArticles([article({ reply: '1 Reply. Reply', retweet: '0 reposts. Repost', like: '2 Likes. Like', views: '245 views. View post analytics' })], 'q')
    expect(post).toMatchObject({ url: 'https://x.com/someone/status/1844000000000000000', body: 'Our support queue doubled overnight.', author: 'Someone', postedAt: '2026-10-08T11:11:54.000Z' })
    expect(post.counts).toEqual({ replies: 1, reposts: 0, likes: 2, views: 245 })
  })

  it('handles thousands separators and K/M; missing buttons are unknown (null)', () => {
    const [post] = extractXArticles([article({ like: '12,345 Likes. Like', views: '1.2M views. View post analytics' })], 'q')
    expect(post.counts).toEqual({ replies: null, reposts: null, likes: 12345, views: 1_200_000 })
  })

  it('keeps the existing fields unchanged', () => {
    const [post] = extractXArticles([article({})], 'q')
    expect(Object.keys(post).sort()).toEqual(['author', 'body', 'counts', 'needsExpansion', 'postedAt', 'query', 'title', 'url'])
  })
})
