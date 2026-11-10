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
    expect(e.pickOurComment([{ id: 'a', text: 'Totally rewritten' }], { text: copied })).toMatchObject({ match: { id: 'a' }, how: 'only' })
    const edited = 'We split triage from answering, and it halved our support backlog within a month!'
    expect(e.pickOurComment([{ id: 'a', text: 'Thanks for sharing this' }, { id: 'b', text: edited }], { text: copied })).toMatchObject({ match: { id: 'b' }, how: 'closest' })
  })
  it('never guesses between close ones; skips comments already tracked and ones posted after it was marked', () => {
    expect(e.pickOurComment([{ id: 'a', text: 'Thanks for sharing' }, { id: 'b', text: 'Great point here' }], { text: copied }).reason).toMatch(/none clearly/)
    expect(e.pickOurComment([{ id: 'a', text: copied }, { id: 'b', text: 'Something else' }], { text: copied, exclude: ['a'] })).toMatchObject({ match: { id: 'b' }, how: 'only' })
    const marked = Date.UTC(2026, 10, 6, 10)
    expect(e.pickOurComment([{ id: 'a', text: 'Edited', at: marked - 60_000 }, { id: 'b', text: 'A later comment', at: marked + 3_600_000 }], { text: copied, before: marked })).toMatchObject({ match: { id: 'a' }, how: 'only' })
    expect(e.pickOurComment([], { text: copied }).reason).toMatch(/not found/)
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
