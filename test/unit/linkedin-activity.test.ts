// The LinkedIn activity reader for the writing style (engagement.js
// linkedInOwnActivity), run in a real headless Chromium against pages shaped
// like LinkedIn's current one: hashed class names, so the text must be found
// by shape (the longest block not inside a profile link or a nested comment),
// never by class. Our own comments and posts only; reposts left out.
import { createRequire } from 'node:module'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')
const e = require('../../automation/vendor/engagement.js')
// eslint-disable-next-line @typescript-eslint/no-explicit-any
let browser: any, page: any
beforeAll(async () => { browser = await chromium.launch(); page = await browser.newPage() }, 60000)
afterAll(async () => { await browser?.close() })

const ME = 'ann-lee-123'
const author = (slug: string, name: string, headline: string) =>
  `<a class="x8f2k" href="https://www.linkedin.com/in/${slug}/"><span class="q1w2" aria-hidden="true">${name}</span><span class="v9z">${headline}</span></a>`
const comment = (id: string, slug: string, name: string, text: string, nested = '') =>
  `<article class="c0ffee" id="replaceableComment_urn:li:comment:(activity:7,${id})">${author(slug, name, 'Founder at Something Long | Building tools for teams')}
   <time class="t1">2w</time><div class="b7"><span dir="ltr"><span>${text}</span></span></div><button class="r2">Like</button><button>Reply</button>${nested}</article>`

describe('LinkedIn activity, by shape', () => {
  it('Comments tab: our comments with their own text (not the name, headline, nested replies or the post above)', async () => {
    await page.setContent(`<main>
      <div class="p9"><div class="z1">The original post by someone else, which is long enough to be a block of text on its own.</div>
        ${comment('1', ME, 'Ann Lee', 'We tried splitting the queue by customer and it worked better than splitting by channel.',
          comment('2', 'bob', 'Bob', 'Interesting, how many agents did you have when you made the switch?'))}
      </div>
      ${comment('3', ME, 'Ann Lee', 'Honestly the checklist matters <a href="https://x.com">more than</a> the tool.')}
      ${comment('4', 'carol', 'Carol', 'A comment by somebody else that we should never read as ours.')}
    </main>`)
    const r = await page.evaluate(e.linkedInOwnActivity, { kind: 'comment', profile: ME })
    expect(r.items).toEqual([
      { id: 'urn:li:comment:(activity:7,1)', text: 'We tried splitting the queue by customer and it worked better than splitting by channel.', at: null },
      { id: 'urn:li:comment:(activity:7,3)', text: 'Honestly the checklist matters more than the tool.', at: null },
    ])
    expect(r.seen).toEqual({ comments: 4, ours: 2, withText: 2 })
  })

  it('Posts tab without data-urn: found by their post links; reposts left out', async () => {
    await page.setContent(`<main>
      <div class="u1"><div class="h1">${author(ME, 'Ann Lee', 'Founder at Something Long')}</div>
        <a class="l" href="https://www.linkedin.com/feed/update/urn:li:activity:111/">2w</a>
        <div class="k3"><span dir="ltr">Most support backlogs are a routing problem, not a staffing problem. Here is what we changed.</span></div></div>
      <div class="u1"><div class="h1">Ann Lee reposted this</div>${author('dan', 'Dan', 'CEO')}
        <a class="l" href="https://www.linkedin.com/posts/dan_some-slug-activity-222-abcd">1w</a>
        <div class="k3"><span dir="ltr">Someone else's post that was only reposted, so it is not our writing at all.</span></div></div>
    </main>`)
    const r = await page.evaluate(e.linkedInOwnActivity, { kind: 'post', profile: ME })
    expect(r.items).toEqual([{ id: 'urn:li:activity:111', text: 'Most support backlogs are a routing problem, not a staffing problem. Here is what we changed.', at: null }])
    expect(r.seen).toEqual({ updates: 2, withText: 1 })
  })

  it('All activity: only posts we wrote; posts we commented on, liked or someone else wrote are left out', async () => {
    await page.setContent(`<main>
      <div class="u1">${author(ME, 'Ann Lee', 'Founder')}<a class="l" href="/feed/update/urn:li:activity:301/">3d</a>
        <div class="k3"><span dir="ltr">Our own post on the All activity page, long enough to be read as a post.</span></div></div>
      <div class="u1"><div class="h1">${author(ME, 'Ann Lee', '')} commented on this</div>${author('erin', 'Erin', 'CTO')}<a class="l" href="/feed/update/urn:li:activity:302/">5d</a>
        <div class="k3"><span dir="ltr">Erin's post that we only commented on, which is not our writing at all.</span></div></div>
      <div class="u1">${author('fred', 'Fred', 'CEO')}<a class="l" href="/feed/update/urn:li:activity:303/">6d</a>
        <div class="k3"><span dir="ltr">Fred's post shown without a header, still not ours, so it is skipped.</span></div></div>
    </main>`)
    const r = await page.evaluate(e.linkedInOwnActivity, { kind: 'post', profile: ME })
    expect(r.items.map((i: { id: string }) => i.id)).toEqual(['urn:li:activity:301'])
  })

  it('X profile page: our posts and replies, not others\' or our reposts of them', async () => {
    await page.setContent(`<main>
      <article data-testid="tweet"><a href="/Me/status/11"><time datetime="2026-11-05T10:00:00.000Z">Nov 5</time></a><div data-testid="tweetText">My own post on X.</div></article>
      <article data-testid="tweet"><div>You reposted</div><a href="/other/status/12"><time datetime="2026-11-04T10:00:00.000Z">Nov 4</time></a><div data-testid="tweetText">Someone else's post.</div></article>
      <article data-testid="tweet"><a href="/me/status/13"><time datetime="2026-11-03T10:00:00.000Z">Nov 3</time></a><div data-testid="tweetText">My reply, handle in another case.</div></article>
    </main>`)
    expect(await page.evaluate(e.xOwnArticles, 'Me')).toEqual([
      { id: '11', text: 'My own post on X.', at: Date.UTC(2026, 10, 5, 10) },
      { id: '13', text: 'My reply, handle in another case.', at: Date.UTC(2026, 10, 3, 10) },
    ])
  })

  it('when nothing is read, keeps the layout without any of the words', async () => {
    await page.setContent(`<main><div class="u1"><a href="/feed/update/urn:li:activity:5/">x</a></div>${comment('9', ME, 'Ann Lee', 'short')}</main>`)
    const r = await page.evaluate(e.linkedInOwnActivity, { kind: 'comment', profile: ME })
    expect(r.items).toEqual([])
    expect(r.seen.shape).toMatch(/^<article\.c0ffee#replaceableComment/)
    expect(r.seen.shape).not.toMatch(/short|Ann Lee|Founder/)
    expect(r.seen.shape).toMatch(/"5"/)                                   // "short": its length only
  })
})
