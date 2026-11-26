// A pasted link to our own comment (Mark as replied): its ID on each
// platform, and links that are not a comment on that post refused.
import { describe, expect, it } from 'vitest'
import { commentFromLink, expandLink, isShortLink, postFromLink } from '../../src/main/services/comment-link'

describe('comment link', () => {
  it('X: a reply link gives x:<id>; the post itself and other sites are refused', () => {
    expect(commentFromLink('x', 'https://x.com/them/status/100', 'https://twitter.com/Me/status/200?s=20')).toEqual({ ok: true, value: { id: 'x:200', url: 'https://x.com/Me/status/200' } })
    expect(commentFromLink('x', 'https://x.com/them/status/100', 'https://x.com/them/status/100').ok).toBe(false)
    expect(commentFromLink('x', 'https://x.com/them/status/100', 'https://example.com/me/status/200').ok).toBe(false)
  })

  it('Reddit: old and new comment links give t1_<id>; a comment on another post is refused', () => {
    const post = 'https://www.reddit.com/r/test/comments/abc/some_title/'
    expect(commentFromLink('reddit', post, 'https://www.reddit.com/r/test/comments/abc/some_title/xyz9/')).toEqual({ ok: true, value: { id: 't1_xyz9', url: 'https://www.reddit.com/r/test/comments/abc/some_title/xyz9/' } })
    expect(commentFromLink('reddit', post, 'https://old.reddit.com/r/test/comments/abc/comment/xyz9')).toMatchObject({ ok: true, value: { id: 't1_xyz9' } })
    expect(commentFromLink('reddit', post, 'https://www.reddit.com/r/test/comments/abc/some_title/')).toMatchObject({ ok: false })
    expect(commentFromLink('reddit', post, 'https://www.reddit.com/r/test/comments/zzz/t/xyz9/')).toMatchObject({ ok: false, error: expect.stringMatching(/another/) })
  })

  it('LinkedIn: "Copy link to comment" (commentUrn or dashCommentUrn) gives the comment URN', () => {
    const post = 'https://www.linkedin.com/feed/update/urn:li:activity:111/'
    const urn = 'urn:li:comment:(activity:111,555)'
    const want = { ok: true, value: { id: urn, url: `https://www.linkedin.com/feed/update/urn:li:activity:111/?commentUrn=${encodeURIComponent(urn)}` } }
    expect(commentFromLink('linkedin', post, `https://www.linkedin.com/feed/update/urn:li:activity:111?commentUrn=${encodeURIComponent(urn)}&dashCommentUrn=x`)).toEqual(want)
    expect(commentFromLink('linkedin', post, `https://www.linkedin.com/feed/update/urn:li:activity:111?dashCommentUrn=${encodeURIComponent('urn:li:fsd_comment:(555,urn:li:activity:111)')}`)).toEqual(want)
    // A /posts/ link with an ugcPost number can't be compared with an activity number.
    expect(commentFromLink('linkedin', 'https://www.linkedin.com/posts/a_b-ugcPost-999-x', `https://www.linkedin.com/feed/update/urn:li:activity:111?commentUrn=${encodeURIComponent(urn)}`).ok).toBe(true)
    expect(commentFromLink('linkedin', post, `https://www.linkedin.com/feed/update/urn:li:activity:222?commentUrn=${encodeURIComponent('urn:li:comment:(activity:222,5)')}`)).toMatchObject({ ok: false })
    expect(commentFromLink('linkedin', post, post)).toMatchObject({ ok: false, error: expect.stringMatching(/Copy link to comment/) })
  })

  it('refuses things that are not links', () => {
    expect(commentFromLink('x', '', 'not a link').ok).toBe(false)
    expect(commentFromLink('reddit', '', 'javascript:alert(1)').ok).toBe(false)
  })
})

describe('post link (Mark as posted in Compose)', () => {
  it('LinkedIn: feed and /posts/ links give the standard address with the post ID', () => {
    expect(postFromLink('linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000001/?utm=x')).toEqual({ ok: true, value: 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000001/' })
    expect(postFromLink('linkedin', 'https://www.linkedin.com/posts/ada_title-words-ugcPost-7400000000000000002-AbCd')).toEqual({ ok: true, value: 'https://www.linkedin.com/feed/update/urn:li:ugcPost:7400000000000000002/' })
    expect(postFromLink('linkedin', 'https://www.linkedin.com/in/ada/')).toMatchObject({ ok: false, error: expect.stringMatching(/Copy link to post/) })
  })
  it('X: a status link; other sites and pages are refused', () => {
    expect(postFromLink('x', 'https://twitter.com/Ada/status/123?s=20')).toEqual({ ok: true, value: 'https://x.com/Ada/status/123' })
    expect(postFromLink('x', 'https://x.com/Ada').ok).toBe(false)
    expect(postFromLink('x', 'https://example.com/Ada/status/1').ok).toBe(false)
  })

  it('short links (lnkd.in, Reddit share links) are followed to the full link, then read', async () => {
    const hops: Record<string, string> = {
      'https://lnkd.in/p/gy5uSSa2': 'https://www.linkedin.com/feed/update/urn:li:ugcPost:7527127570715250690/?dashCommentUrn=urn%3Ali%3Afsd_comment%3A%287529185538248167424%2Curn%3Ali%3AugcPost%3A7527127570715250690%29',
      'https://www.reddit.com/r/test/s/AbC123': '/r/test/comments/abc12/some_title/def34/',
    }
    const fake = (async (url: string) => ({ headers: new Headers(hops[url] ? { location: hops[url] } : {}) })) as unknown as typeof fetch
    const li = await expandLink('https://lnkd.in/p/gy5uSSa2', fake)
    expect(commentFromLink('linkedin', 'https://www.linkedin.com/feed/update/urn:li:ugcPost:7527127570715250690/', li)).toMatchObject({ ok: true, value: { id: 'urn:li:comment:(ugcPost:7527127570715250690,7529185538248167424)' } })
    const rd = await expandLink('https://www.reddit.com/r/test/s/AbC123', fake)
    expect(commentFromLink('reddit', 'https://www.reddit.com/r/test/comments/abc12/some_title/', rd)).toMatchObject({ ok: true, value: { id: 't1_def34' } })
    expect(isShortLink('https://www.linkedin.com/feed/update/urn:li:activity:1/')).toBe(false)
    expect(await expandLink('https://x.com/a/status/1', fake)).toBe('https://x.com/a/status/1')   // full links are not fetched
  })
})
