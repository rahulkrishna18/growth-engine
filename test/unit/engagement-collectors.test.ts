// Analytics collectors (automation/vendor/engagement.js): reading engagement
// from each platform's own data, and finding our comments by exact text and
// account. Samples follow the shapes observed on the real sites on
// 2026-10-13 (docs/ANALYTICS.md), with made-up IDs and text.
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const e = require('../../automation/vendor/engagement.js') as any

// ---- X ----
const tweet = (id: string, handle: string, fullText: string, range: [number, number] | null, legacy: Record<string, unknown> = {}, views: unknown = { count: '7', state: 'EnabledWithCount' }) => ({
  rest_id: id, core: { user_results: { result: { core: { screen_name: handle } } } }, views,
  legacy: { full_text: fullText, ...(range ? { display_text_range: range } : {}), favorite_count: 2, reply_count: 1, retweet_count: 0, quote_count: 0, bookmark_count: 3, ...legacy },
})
const detail = (...tweets: unknown[]) => ({ data: { threaded_conversation_with_injections_v2: { instructions: [{ entries: tweets.map((t) => ({ content: { itemContent: { tweet_results: { result: t } } } })) }] } } })

describe('X', () => {
  it('reads the visible text of a reply (without its leading @mentions)', () => {
    expect(e.xVisibleText({ full_text: '@founder @team Nice', display_text_range: [15, 19] })).toBe('Nice')
    expect(e.xVisibleText({ full_text: '@a 👍 works', display_text_range: [3, 10] })).toBe('👍 works')
    expect(e.xVisibleText({ full_text: '@a @b no range here' })).toBe('no range here')
  })

  it('reads exact counts, and views only when X shows them', () => {
    const tweets = e.xTweetsFromPayload(detail(tweet('100', 'them', 'Their post', [0, 10]), tweet('200', 'Me', '@them Nice', [6, 10], { in_reply_to_status_id_str: '100' }), tweet('300', 'Me', 'Hidden', [0, 6], {}, { state: 'Enabled' })))
    expect(tweets.get('200')).toMatchObject({ handle: 'Me', text: 'Nice', inReplyTo: '100', likes: 2, replies: 1, reposts: 0, quotes: 0, bookmarks: 3, views: 7 })
    expect(tweets.get('300').views).toBeNull()
    expect(e.xMetrics(tweets.get('200'))).toEqual({ likes: 2, replies: 1, shares: 0, views: 7, extra: { quotes: 0, bookmarks: 3 } })
  })

  it('finds our reply by account, text and the post it replies to; two identical replies are not "found"', () => {
    const one = e.xTweetsFromPayload(detail(tweet('200', 'Me', '@them Nice', [6, 10], { in_reply_to_status_id_str: '100' }), tweet('201', 'other', '@them Nice', [6, 10], { in_reply_to_status_id_str: '100' })))
    expect(e.findXReply(one, { text: 'Nice', handle: 'me', parentId: '100' }).map((t: { id: string }) => t.id)).toEqual(['200'])
    const two = e.xTweetsFromPayload(detail(tweet('200', 'Me', '@them Nice', [6, 10], { in_reply_to_status_id_str: '100' }), tweet('202', 'Me', '@them Nice', [6, 10], { in_reply_to_status_id_str: '100' })))
    expect(e.findXReply(two, { text: 'Nice', handle: 'Me', parentId: '100' })).toHaveLength(2)
  })

  it('lists our replies to the post with their time, for a reply edited on X', () => {
    const tweets = e.xTweetsFromPayload(detail(tweet('200', 'Me', '@them Edited on X', [6, 17], { in_reply_to_status_id_str: '100', created_at: 'Fri Nov 06 10:00:00 +0000 2026' }), tweet('201', 'other', '@them Hi', [6, 8], { in_reply_to_status_id_str: '100' })))
    expect(e.ourXReplies(tweets, { handle: 'me', parentId: '100' })).toMatchObject([{ id: '200', text: 'Edited on X', at: Date.UTC(2026, 10, 6, 10) }])
  })
})

// ---- which of our comments is this one (edited on the site, or not) ----
describe('our comment on a post', () => {
  const copied = 'We split triage from answering and it halved our support backlog in a month'
  it('exact text wins; two with the same text are not "found"', () => {
    expect(e.pickOurComment([{ id: 'a', text: 'Old one' }, { id: 'b', text: copied }], { text: copied })).toMatchObject({ match: { id: 'b' }, how: 'exact' })
    expect(e.pickOurComment([{ id: 'a', text: copied }, { id: 'b', text: copied }], { text: copied }).reason).toMatch(/more than one/)
  })
  it('edited on the site: the only comment of ours, or the one clearly closest in words', () => {
    expect(e.pickOurComment([{ id: 'a', text: 'We split triage by customer and it halved our backlog' }], { text: copied })).toMatchObject({ match: { id: 'a' }, how: 'only' })
    const edited = 'We split triage from answering, and it halved our support backlog within a month!'
    expect(e.pickOurComment([{ id: 'a', text: 'Thanks for sharing this' }, { id: 'b', text: edited }], { text: copied })).toMatchObject({ match: { id: 'b' }, how: 'closest' })
  })
  it('never guesses between close ones; skips comments already tracked and ones posted after it was marked', () => {
    expect(e.pickOurComment([{ id: 'a', text: 'Thanks for sharing' }, { id: 'b', text: 'Great point here' }], { text: copied }).reason).toMatch(/none clearly/)
    expect(e.pickOurComment([{ id: 'a', text: copied }, { id: 'b', text: 'Something else' }], { text: copied, exclude: ['a'] }).reason).toMatch(/not found/)   // the only one left, but nothing in common
    const marked = Date.UTC(2026, 10, 6, 10)
    expect(e.pickOurComment([{ id: 'a', text: 'Edited', at: marked - 60_000 }, { id: 'b', text: 'A later comment', at: marked + 3_600_000 }], { text: copied, before: marked }).reason).toMatch(/not found/)
    expect(e.pickOurComment([{ id: 'a', text: 'Edited', at: marked - 60_000 }, { id: 'b', text: 'A later comment', at: marked + 3_600_000 }], { text: copied, after: marked - 300_000, before: marked })).toMatchObject({ match: { id: 'a' }, how: 'only' })
    expect(e.pickOurComment([], { text: copied }).reason).toMatch(/not found/)
  })
  it('"I\'ve posted" clicked without posting: an older comment of ours is never taken for it', () => {
    const copiedAt = Date.UTC(2026, 10, 16, 9, 0)
    const markedAt = Date.UTC(2026, 10, 16, 9, 5)
    const older = { id: 'old', text: 'A comment we wrote last week about something else entirely.', at: Date.UTC(2026, 10, 9) }
    // With times (X, Reddit): only what was published between Copy & open and Mark as posted counts.
    expect(e.pickOurComment([older], { text: copied, after: copiedAt, before: markedAt }).reason).toMatch(/not found/)
    expect(e.pickOurComment([older, { id: 'new', text: 'Rewritten completely on the site.', at: copiedAt + 120_000 }], { text: copied, after: copiedAt, before: markedAt })).toMatchObject({ match: { id: 'new' }, how: 'only' })
    // Without times (LinkedIn): the only one left must share enough words.
    expect(e.pickOurComment([{ id: 'li', text: older.text }], { text: copied }).reason).toMatch(/not found/)
  })

  it('counts words, not their order or punctuation; extra words around them do not lower it', () => {
    expect(e.closeness('Halved our backlog', 'Ada Admin · Founder — halved our backlog. Like Reply')).toBe(1)
    expect(e.closeness('one two three four', 'one two')).toBe(0.5)
  })
})

// ---- LinkedIn ----
// As on the page: {"key":{"key":{"value":{"$case":"id","id":"…"}}},"value":{…}}
// or, with a namespace, {"key":{"key":{"value":{…,"id":"…"}},"namespace":"…"},"value":{…}}
const key = (id: string, value: string, ns = '') => `{"key":{"key":{"value":{"$case":"id","id":"${id}"}}${ns ? `,"namespace":"${ns}"}` : '}'},"value":${value}}`
const int = (n: number) => `{"$case":"intValue","intValue":${n}}`
const POST = 'urn:li:activity:7000000000000000001'
const COMMENT = 'urn:li:comment:(activity:7000000000000000001,7000000000000000099)'
const page = [
  // reactionsCount holds an expression; the next key's number must not be taken for it
  key(`reactionsCount-${POST}`, '{"$case":"expression","expression":{"isReactive":true}}'),
  key(`commentCount-${POST}`, int(4)), key(`repostCount-${POST}`, int(1)),
  key(`ReactionType_LIKE_${POST}`, int(40)), key(`ReactionType_EMPATHY_${POST}`, int(1)), key(`ReactionType_PRAISE_${POST}`, int(0)),
  key(`hasHiddenFilteredComments-${POST}`, '{"$case":"booleanValue","booleanValue":true}'),
  key(`ReactionType_LIKE_${COMMENT}`, int(3)), key(`ReactionType_PRAISE_${COMMENT}`, int(1)),
  key(`replyCountBinding-${COMMENT}`, int(2), 'CommentReplyCount'),
].join(',')

describe('LinkedIn', () => {
  it('reads a post: reactions as the sum of the types (not the expression), comments, reposts', () => {
    expect(e.linkedInPostMetrics(page, POST)).toEqual({ likes: 41, replies: 4, shares: 1, views: null, extra: { reactionTypes: { LIKE: 40, EMPATHY: 1, PRAISE: 0 } } })
  })
  it('reads the escaped form inside the page HTML too', () => {
    expect(e.linkedInPostMetrics(page.replace(/"/g, '\\"'), POST).replies).toBe(4)
  })
  it('reads a comment: its reactions and replies; views and reposts are N/A', () => {
    expect(e.linkedInCommentMetrics(page, COMMENT)).toEqual({ likes: 4, replies: 2, shares: null, views: null, extra: { reactionTypes: { LIKE: 3, PRAISE: 1 } } })
  })
  it('says when the data is not there, and when LinkedIn hides comments', () => {
    expect(e.linkedInCommentMetrics(page, 'urn:li:comment:(activity:1,2)')).toBeNull()
    expect(e.linkedInPostMetrics(page, 'urn:li:activity:1')).toBeNull()
    expect(e.linkedInHidesComments(page, POST)).toBe(true)
    expect(e.linkedInHidesComments(key(`hasHiddenFilteredComments-${POST}`, '{"$case":"booleanValue","booleanValue":false}'), POST)).toBe(false)
  })
  it('builds a link straight to a comment', () => {
    expect(e.linkedInCommentUrl(COMMENT)).toBe('https://www.linkedin.com/feed/update/urn:li:activity:7000000000000000001/?commentUrn=urn%3Ali%3Acomment%3A(activity%3A7000000000000000001%2C7000000000000000099)')
  })
})

// ---- Reddit ----
const t1 = (name: string, author: string, body: string, replies: unknown = '') => ({ kind: 't1', data: { name, author, body, permalink: `/r/x/comments/abc/t/${name.slice(3)}/`, replies } })
const listing = (...children: unknown[]) => ({ kind: 'Listing', data: { children } })

describe('Reddit', () => {
  it('finds our comment in a thread, also as a reply, and only ours', () => {
    const tree = [listing({ kind: 't3', data: { name: 't3_abc' } }), listing(t1('t1_a', 'someone', 'Same words'), t1('t1_b', 'other', 'Hello', listing(t1('t1_c', 'me', 'Same words'))))]
    expect(e.findRedditComments(tree, { text: 'Same  words', user: 'me' })).toEqual([{ id: 't1_c', url: 'https://www.reddit.com/r/x/comments/abc/t/c/' }])
    expect(e.findRedditComments(tree, { text: 'Same words', user: 'me', exclude: ['t1_c'] })).toEqual([])
  })
  it('lists all our comments in a thread with text and time, for one edited on Reddit', () => {
    const tree = [listing(), listing({ kind: 't1', data: { ...t1('t1_c', 'me', 'Edited  on Reddit').data, created_utc: 1_800_000_000 } }, t1('t1_d', 'other', 'Hi'))]
    expect(e.ourRedditComments(tree, { user: 'me' })).toEqual([{ id: 't1_c', url: 'https://www.reddit.com/r/x/comments/abc/t/c/', text: 'Edited on Reddit', at: 1_800_000_000_000 }])
  })
  it('X: posts from the profile tab, replies from the Replies tab, read from the page; X\'s data adds the full text', async () => {
    const listeners: ((r: unknown) => void)[] = []
    let url = 'https://x.com/home'
    const onPage: Record<string, { id: string; text: string; at: number | null }[]> = {
      'https://x.com/Me': [{ id: '301', text: 'A post of mine', at: Date.UTC(2026, 10, 5, 10) }],
      'https://x.com/Me/with_replies': [{ id: '301', text: 'A post of mine', at: Date.UTC(2026, 10, 5, 10) }, { id: '300', text: 'A reply of mine… Show more', at: Date.UTC(2026, 10, 6, 10) }],
    }
    const payload = detail(tweet('300', 'Me', '@them A reply of mine, in full', [6, 30], { in_reply_to_status_id_str: '100', created_at: 'Fri Nov 06 10:00:00 +0000 2026' }), tweet('303', 'other', 'Not mine', [0, 8]))
    const page = {
      url: () => url,
      goto: async (u: string) => { url = u; if (/with_replies/.test(u)) for (const l of listeners) l({ url: () => 'https://x.com/i/api/graphql/abc/UserTweetsAndReplies?v=1', json: async () => payload }) },
      on: (_e: string, l: (r: unknown) => void) => { listeners.push(l) },
      off: () => {},
      locator: () => ({ getAttribute: async () => '/Me', first: () => ({ waitFor: async () => {} }) }),
      evaluate: async (_fn: unknown, handle: string) => (handle === 'Me' ? onPage[url] || [] : []),
      mouse: { wheel: async () => {} },
      waitForTimeout: async () => {},
    }
    const r = await e.readOwnHistory('x', page, {})
    expect(r.items).toEqual([
      { id: 'x:300', kind: 'comment', text: 'A reply of mine, in full', at: Date.UTC(2026, 10, 6, 10) },
      { id: 'x:301', kind: 'post', text: 'A post of mine', at: Date.UTC(2026, 10, 5, 10) },
    ])
    expect(r.seen).toEqual({ handle: 'Me', answers: 1, fromData: 2, onPosts: 1, onReplies: 2, ours: 2 })
  })

  it('finds posts published by hand among our latest posts: exact, edited, cut off by "…see more"; posts only; never guessing', async () => {
    const visited: string[] = []
    let url = 'https://x.com/home'
    const page = {
      url: () => url,
      goto: async (u: string) => { url = u; visited.push(u) },
      on: () => {}, off: () => {},
      locator: () => ({ getAttribute: async () => '/Me', first: () => ({ waitFor: async () => {} }) }),
      evaluate: async () => (url === 'https://x.com/Me' ? [
        { id: '11', text: 'Support backlogs are a routing problem, not a staffing problem.', at: Date.UTC(2026, 10, 16, 9) },
        { id: '12', text: 'Guardrails govern what an agent does next. They do not tell it what other agents tried, and that gap matters for every team.', at: Date.UTC(2026, 10, 16, 8) },
        { id: '13', text: 'Something else entirely about hiring.', at: Date.UTC(2026, 10, 15, 8) },
      ] : []),
      mouse: { wheel: async () => {} }, waitForTimeout: async () => {},
    }
    const marked = Date.UTC(2026, 10, 16, 10)
    const r = await e.findOwnPosts('x', page, { exclude: ['x:13'], wants: [
      { key: 'a', text: 'Support backlogs are a routing problem, not a staffing problem.', before: marked },
      { key: 'b', text: 'Guardrails govern what an agent does next. They do not tell it what every other agent on the team already tried. That gap matters.', before: marked },
      { key: 'c', text: 'A post that is not on the profile at all, about pricing pages.', before: marked },
    ] })
    expect(r.results).toEqual([
      { key: 'a', found: 1, id: 'x:11', url: 'https://x.com/Me/status/11', how: 'exact' },
      { key: 'b', found: 1, id: 'x:12', url: 'https://x.com/Me/status/12', how: 'only' },        // the only one left: 11 taken, 13 already tracked
      { key: 'c', found: 0, reason: 'not found among your latest posts' },
    ])
    expect(visited).toEqual(['https://x.com/Me'])                                              // posts only: no Replies tab
    // LinkedIn cuts long posts off: most of the visible text in the post still counts.
    const long = 'Addy Osmani agent skills picked up nearly 800 GitHub stars in a day. The appetite for guardrails on AI coding agents is clearly real. But guardrails govern what an agent does next.'
    expect(e.eitherWay(long, 'Addy Osmani agent skills picked up nearly 800 GitHub stars in a day. The appetite for guardrails …see more')).toBeGreaterThan(0.8)
  })

  it('reads our own latest comments and posts for the writing style: older ones too (no date filter), removed ones left out', async () => {
    const asked: string[] = []
    const page = {
      goto: async () => {},
      evaluate: async (_fn: unknown, path: string) => {
        asked.push(path)
        if (path.startsWith('/api/me.json')) return { status: 200, body: { data: { name: 'me' } } }
        if (path.startsWith('/user/me/comments.json')) return { status: 200, body: { data: { children: [
          { data: { name: 't1_new', body: 'A newer comment of mine.', created_utc: 2000 } },
          { data: { name: 't1_gone', body: '[removed]', created_utc: 2100 } },
          { data: { name: 't1_old', body: 'An older one.', created_utc: 500 } },
        ] } } }
        return { status: 200, body: { data: { children: [{ data: { name: 't3_p', title: 'My post', is_self: true, selftext: 'Its text.', created_utc: 1500 } }] } } }
      },
    }
    const r = await e.readOwnHistory('reddit', page, {})
    expect(r).toMatchObject({ used: 3, seen: { items: 4, ours: 3 }, items: [
      { id: 't1_new', kind: 'comment', text: 'A newer comment of mine.', at: 2_000_000 },
      { id: 't3_p', kind: 'post', text: 'My post\nIts text.', at: 1_500_000 },
      { id: 't1_old', kind: 'comment', text: 'An older one.', at: 500_000 },
    ] })
    // The bug this guards against: a "since" left over from an earlier read that found nothing hid everything older.
    expect((await e.readOwnHistory('reddit', page, { since: Date.now() })).items).toHaveLength(3)
    expect(asked.filter((p) => p.startsWith('/user/me/')).every((p) => /[?&]limit=10\b/.test(p))).toBe(true)   // 10 comments and 10 posts at most
  })
  it('LinkedIn: our posts (Posts tab) and our comments (Comments tab), one page each; says what the pages held', async () => {
    const visited: string[] = []
    let url = 'https://www.linkedin.com/feed/'
    const page = {
      goto: async (u: string) => { visited.push(u); url = /\/in\/me\//.test(u) ? 'https://www.linkedin.com/in/ann-lee/' : u },
      waitForURL: async () => {}, waitForFunction: async () => {}, url: () => url, waitForTimeout: async () => {}, mouse: { wheel: async () => {} },
      evaluate: async (_fn: unknown, { kind }: { kind: string }) => (kind === 'post'
        ? { items: [{ id: 'urn:li:activity:1', text: 'A post of mine.', at: null }], seen: { updates: 3, withText: 1 } }
        : { items: [{ id: 'urn:li:comment:(activity:9,2)', text: 'A comment of mine.', at: null }, { id: null, text: 'One without an ID.', at: null }, ...Array.from({ length: 10 }, (_, i) => ({ id: `c${i}`, text: `Older comment ${i}.`, at: null }))], seen: { comments: 14, ours: 12, withText: 12 } }),
    }
    const r = await e.readOwnHistory('linkedin', page, {})
    // At most 10 comments: the newest (first on the page) ones.
    expect(r.items.filter((i: { kind: string }) => i.kind === 'comment')).toHaveLength(10)
    expect(r.items.slice(0, 3)).toEqual([
      { id: 'urn:li:activity:1', kind: 'post', text: 'A post of mine.', at: null },
      { id: 'urn:li:comment:(activity:9,2)', kind: 'comment', text: 'A comment of mine.', at: null },
      { id: null, kind: 'comment', text: 'One without an ID.', at: null },
    ])
    expect(r.seen).toMatchObject({ profile: 'ann-lee', shares: { updates: 3, withText: 1 }, comments: { comments: 14, ours: 12, withText: 12 }, sharesWait: 0, commentsWait: 0 })
    expect(visited.slice(1)).toEqual(['https://www.linkedin.com/in/ann-lee/recent-activity/shares/', 'https://www.linkedin.com/in/ann-lee/recent-activity/comments/'])
    expect(r.used).toBe(3)
  })
  // T18 (D10): Reddit answers HTTP 403 to its .json endpoints; numbers come from our own profile pages.
  const profilePage = (pages: Record<string, unknown>) => {
    const visited: string[] = []
    let url = ''
    return { visited, page: {
      goto: async (u: string) => { url = u; visited.push(u) },
      waitForTimeout: async () => {},
      evaluate: async () => pages[url] ?? { items: [], user: '', url, title: 'Reddit', things: 0 },
    } }
  }
  const COMMENTS = 'https://old.reddit.com/user/me/comments/?sort=new&limit=100'
  const SUBMITTED = 'https://old.reddit.com/user/me/submitted/?sort=new&limit=100'
  it('Analytics: comments and posts from our profile pages (one page each); no reply count for comments; removed and older ones said so', async () => {
    const { page, visited } = profilePage({
      [COMMENTS]: { url: COMMENTS, things: 3, items: [
        { id: 't1_c1', score: 4, comments: null, text: 'That  tracks with what practitioners find.', permalink: '/r/Ai4Privacy/comments/1xvk0d1/t/c1/', at: 1000 },
        { id: 't1_gone', score: 1, comments: null, text: '[removed]', permalink: '/r/x/comments/abc/t/gone/', at: 900 },
      ] },
      [SUBMITTED]: { url: SUBMITTED, things: 2, items: [{ id: 't3_p1', score: 12, comments: 3, text: 'My post', permalink: '/r/x/comments/p1/my_post/', at: 800 },
        { id: 't3_p2', score: 1, comments: 1, text: 'Removed post', permalink: '/r/x/comments/p2/removed/', at: 700 }] },
      // Each post's own page: what it says to its author (the profile still lists a removed post).
      'https://www.reddit.com/comments/p1/': '',
      'https://www.reddit.com/comments/p2/': 'this post has been removed by the moderators of r/opensource.',
    })
    const items = [
      { key: 'a', kind: 'comment', externalId: 't1_c1', pageUrl: 'https://www.reddit.com/r/Ai4Privacy/comments/1xvk0d1/' },
      { key: 'b', kind: 'comment', externalId: 't1_gone', pageUrl: 'u' },
      { key: 'c', kind: 'comment', externalId: 't1_old', pageUrl: 'u' },
      { key: 'd', kind: 'post', externalId: 't3_p1', pageUrl: 'u' },
      { key: 'e', kind: 'post', externalId: 't3_p2', pageUrl: 'u' },
    ]
    const r = await e.collectReddit(page, items, 5)
    expect(visited).toEqual([COMMENTS, SUBMITTED, 'https://www.reddit.com/comments/p1/', 'https://www.reddit.com/comments/p2/'])
    expect(r.used).toBe(4)
    expect(r.results).toEqual([
      { key: 'a', source: 'profile_page', metrics: { likes: 4, replies: null, shares: null, views: null, extra: {} }, text: 'That tracks with what practitioners find.' },
      { key: 'b', gone: true, missing: 'removed or deleted' },
      { key: 'c', missing: 'not among your newest 100 comments on your Reddit profile' },
      { key: 'd', source: 'profile_page', metrics: { likes: 12, replies: 3, shares: null, views: null, extra: {} } },
      { key: 'e', gone: true, missing: 'this post has been removed by the moderators of r/opensource' },
    ])
    expect(['[ Removed by Reddit ]', '[deleted]'].every(e.removedText)).toBe(true)
    // Comments only: the posts page is not loaded; no .json request anywhere.
    const only = profilePage({ [COMMENTS]: { url: COMMENTS, things: 1, items: [] } })
    await e.collectReddit(only.page, [items[0]], 5)
    expect(only.visited).toEqual([COMMENTS])
  })
  it('Analytics: an unreadable profile page is an error, not "missing"; the page limit is kept', async () => {
    const { page } = profilePage({ [COMMENTS]: { items: [], url: 'https://old.reddit.com/login', title: 'Log in', things: 0 } })
    expect((await e.collectReddit(page, [{ key: 'a', kind: 'comment', externalId: 't1_c1', pageUrl: 'u' }], 5)).results).toEqual([{ key: 'a', error: 'not signed in to Reddit' }])
    const limited = profilePage({})
    const r = await e.collectReddit(limited.page, [{ key: 'a', kind: 'comment', externalId: 't1_c1', pageUrl: 'u' }, { key: 'b', kind: 'post', externalId: 't3_p', pageUrl: 'u' }], 1)
    expect(r.results).toContainEqual({ key: 'b', error: 'page limit reached' })
    expect(limited.visited).toHaveLength(1)
  })
  it('finds our comment on a post from our profile comments page (only comments on that post)', async () => {
    const { page, visited } = profilePage({ [COMMENTS]: { url: COMMENTS, things: 3, items: [
      { id: 't1_mine', score: 1, comments: null, text: 'That tracks with what a lot of practitioners find.', permalink: '/r/Ai4Privacy/comments/1xvk0d1/for_pii/mine/', at: 2000 },
      { id: 't1_elsewhere', score: 1, comments: null, text: 'That tracks with what a lot of practitioners find.', permalink: '/r/other/comments/zzz/t/elsewhere/', at: 2100 },
    ] } })
    const r = await e.findComment('reddit', page, { postUrl: 'https://www.reddit.com/r/Ai4Privacy/comments/1xvk0d1/for_pii/', text: 'That tracks with what a lot of practitioners find.', after: 1000, before: 3000 })
    expect(r).toMatchObject({ found: 1, id: 't1_mine', url: 'https://www.reddit.com/r/Ai4Privacy/comments/1xvk0d1/for_pii/mine/', used: 1 })
    expect(visited).toEqual([COMMENTS])
  })
  it('counts direct replies, including the ones Reddit folds into "more"', () => {
    const body = [listing(), listing(t1('t1_c', 'me', 'x', listing(t1('t1_d', 'a', 'r1'), t1('t1_e', 'b', 'r2'), { kind: 'more', data: { count: 3 } })))]
    expect(e.redditReplyCount(body)).toBe(5)
  })
  it('reads score, comments and upvote ratio; removed or deleted means gone', () => {
    expect(e.redditItemMetrics({ name: 't3_abc', score: 12, num_comments: 4, upvote_ratio: 0.9 })).toEqual({ gone: '', metrics: { likes: 12, replies: 4, shares: null, views: null, extra: { upvoteRatio: 0.9 } } })
    expect(e.redditItemMetrics({ name: 't1_c', score: 2, body: 'hi' }).metrics).toEqual({ likes: 2, replies: null, shares: null, views: null, extra: {} })
    expect(e.redditItemMetrics({ name: 't3_abc', score: 1, removed_by_category: 'moderator' }).gone).toMatch(/moderator/)
    expect(e.redditItemMetrics({ name: 't1_c', score: 1, body: '[deleted]', author: '[deleted]' }).gone).toBeTruthy()
  })
})
