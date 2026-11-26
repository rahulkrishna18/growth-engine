// Analytics: engagement on our own published posts and comments, read on the
// user's computer with their signed-in sessions. Read-only: nothing here
// types, reacts or posts.
//
// What each platform gives was verified on real accounts (2026-10-13), see
// docs/ANALYTICS.md. A metric the platform does not give is null ("N/A"),
// never 0.
//
//   X        the post or reply page; X's own data (TweetDetail) has exact
//            likes, replies, reposts, quotes, bookmarks and views.
//   LinkedIn the post page; LinkedIn's page data has reactions per type,
//            comment and repost counts for the post, and reactions per type
//            and the reply count for each comment (by its URN). One page per
//            post page; LinkedIn shows no views here (impressions exist only
//            on a separate analytics page for our own posts, which is not
//            read, to keep it to one page per post).
//   Reddit   our own profile pages (D10, 17 Nov 2026: Reddit answers HTTP 403
//            to its .json data endpoints): the newest 100 of our comments
//            and of our posts, one page each, with the score, and for posts
//            the comment count. The profile shows no reply count for a
//            comment (N/A). Reddit gives a net score (no separate likes) and
//            no views or shares.
//
// Our comments are found among our own account's comments on the post: by
// exact text first, then (the text may have been edited on the site) the only
// one of ours, or the one clearly closest in words (pickOurComment); never by
// guessing between close ones.

const norm = (s) => String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const toNumber = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

// ---- which of our comments on a post is this one ----
const words = (s) => new Set(String(s || '').toLowerCase().match(/[\p{L}\p{N}]+/gu) || []);
// Share of the wanted text's words found in a candidate (0..1); extra words
// around it (LinkedIn's name and headline) do not lower it.
function closeness(want, text) {
  const w = words(want);
  if (!w.size) return 0;
  const t = words(text);
  let n = 0;
  for (const x of w) if (t.has(x)) n += 1;
  return n / w.size;
}
const CLOCK_SLACK = 10 * 60_000;
const MIN_CLOSE = 0.5;
const CLEAR_LEAD = 0.2;
const ONLY_MIN = 0.3;          // "the only one left" needs this much of the words, unless its time confirms it
// candidates: our account's comments on the post, [{ id, text, at? }].
// after, before: when it was copied and when the person said it was posted
// (posted by hand: only what was published in between counts, with slack);
// exclude: IDs already tracked for our other comments. Exact text wins; else
// the only candidate (if its time is in that window, or it shares enough
// words: a click on "I've posted" without posting must not take an older one);
// else the closest, if close enough and clearly ahead.
// Returns { match, how: 'exact' | 'only' | 'closest' } or { reason }.
// score: how close a candidate is (default closeness; posts use either-way closeness, see findOwnPosts).
function pickOurComment(candidates, { text, after, before, exclude = [], isExact, score = closeness }) {
  const want = norm(text);
  const same = isExact || ((c) => norm(c.text) === want);
  const left = candidates.filter((c) => !exclude.includes(c.id) && !(before && c.at && c.at > before + CLOCK_SLACK) && !(after && c.at && c.at < after - CLOCK_SLACK));
  const exact = left.filter(same);
  if (exact.length === 1) return { match: exact[0], how: 'exact' };
  if (exact.length > 1) return { reason: 'more than one comment with this text' };
  if (!left.length) return { reason: 'not found on the post' };
  if (left.length === 1) {
    const c = left[0];
    const inWindow = !!(after && before && c.at);
    if (inWindow || score(want, c.text) >= ONLY_MIN) return { match: c, how: 'only' };
    return { reason: 'not found on the post' };
  }
  const scored = left.map((c) => ({ c, s: score(want, c.text) })).sort((a, b) => b.s - a.s);
  if (scored[0].s >= MIN_CLOSE && scored[0].s - scored[1].s >= CLEAR_LEAD) return { match: scored[0].c, how: 'closest' };
  return { reason: 'more than one comment of ours on the post, none clearly this one' };
}

// ---- page data, collected while it arrives ----
// LinkedIn streams its page data and can cancel a stream once drawn; reading
// a body afterwards then fails. The data is collected as it arrives, in a CDP
// session of our own (as LinkedIn discovery does in browser.js).
async function captureResponses(page, isWanted) {
  const texts = [];
  const pending = new Set();
  let stop;
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable', { maxTotalBufferSize: 256 * 1024 * 1024, maxResourceBufferSize: 64 * 1024 * 1024 });
    const loading = new Map();
    cdp.on('Network.responseReceived', ({ requestId, response }) => {
      if (!isWanted(response.url)) return;
      const entry = { chunks: [], streaming: false };
      loading.set(requestId, entry);
      const done = new Promise((resolve) => {
        entry.finish = (failed) => {
          if (entry.streaming && entry.chunks.length) return resolve(Buffer.concat(entry.chunks).toString('utf8'));
          if (failed) return resolve('');
          cdp.send('Network.getResponseBody', { requestId })
            .then((r) => resolve(r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body), () => resolve(''));
        };
        cdp.send('Network.streamResourceContent', { requestId }).then((r) => {
          entry.streaming = true;
          if (r.bufferedData) entry.chunks.unshift(Buffer.from(r.bufferedData, 'base64'));
        }).catch(() => {});
      }).then((text) => { if (text) texts.push(text); }).finally(() => pending.delete(done));
      pending.add(done);
    });
    cdp.on('Network.dataReceived', ({ requestId, data }) => { const e = loading.get(requestId); if (e && data) e.chunks.push(Buffer.from(data, 'base64')); });
    const finish = (requestId, failed) => { const e = loading.get(requestId); if (e) { loading.delete(requestId); e.finish(failed); } };
    cdp.on('Network.loadingFinished', ({ requestId }) => finish(requestId, false));
    cdp.on('Network.loadingFailed', ({ requestId }) => finish(requestId, true));
    stop = () => { for (const id of [...loading.keys()]) finish(id, true); cdp.detach().catch(() => {}); };
  } catch (e) {
    const onResponse = (r) => { if (isWanted(r.url())) { const p = r.text().then((t) => { texts.push(t); }, () => {}).finally(() => pending.delete(p)); pending.add(p); } };
    page.on('response', onResponse);
    stop = () => page.off('response', onResponse);
  }
  return {
    // All text collected so far (after waiting up to `ms` for responses still arriving).
    async text(ms = 8000) {
      let timer;
      await Promise.race([Promise.allSettled([...pending]), new Promise((r) => { timer = setTimeout(r, ms); })]);
      clearTimeout(timer);
      return texts.join('\n');
    },
    stop: () => stop(),
  };
}

// ---- X ----
// The text a person sees: X keeps a reply's leading @mentions in full_text
// and marks the visible part with display_text_range (in characters).
function xVisibleText(legacy, noteText) {
  if (noteText) return norm(String(noteText).replace(/^(?:@\w+\s+)+/, ''));
  const full = String((legacy && legacy.full_text) || '');
  const range = legacy && Array.isArray(legacy.display_text_range) ? legacy.display_text_range : null;
  if (range) return norm(Array.from(full).slice(range[0], range[1]).join(''));
  return norm(full.replace(/^(?:@\w+\s+)+/, ''));
}

// Every tweet in an X GraphQL payload (TweetDetail, CreateTweet), by ID.
function xTweetsFromPayload(payload, out = new Map(), seen = new Set()) {
  if (!payload || typeof payload !== 'object' || seen.has(payload)) return out;
  seen.add(payload);
  const legacy = payload.legacy;
  if (payload.rest_id && /^\d+$/.test(String(payload.rest_id)) && legacy && (legacy.full_text !== undefined || legacy.favorite_count !== undefined)) {
    const user = payload.core && payload.core.user_results && payload.core.user_results.result;
    const handle = (user && ((user.core && user.core.screen_name) || (user.legacy && user.legacy.screen_name))) || legacy.screen_name || '';
    const note = payload.note_tweet && payload.note_tweet.note_tweet_results && payload.note_tweet.note_tweet_results.result;
    const views = payload.views && payload.views.state === 'EnabledWithCount' ? toNumber(payload.views.count) : null;
    const at = Date.parse(legacy.created_at || '');
    out.set(String(payload.rest_id), {
      id: String(payload.rest_id), handle, text: xVisibleText(legacy, note && note.text), inReplyTo: String(legacy.in_reply_to_status_id_str || ''), at: Number.isFinite(at) ? at : null,
      likes: toNumber(legacy.favorite_count), replies: toNumber(legacy.reply_count), reposts: toNumber(legacy.retweet_count),
      quotes: toNumber(legacy.quote_count), bookmarks: toNumber(legacy.bookmark_count), views,
    });
  }
  for (const v of Object.values(payload)) xTweetsFromPayload(v, out, seen);
  return out;
}

const xMetrics = (t) => ({ likes: t.likes, replies: t.replies, shares: t.reposts, views: t.views, extra: { quotes: t.quotes, bookmarks: t.bookmarks } });

// Our replies to that post (same account, replying to it).
function ourXReplies(tweets, { handle, parentId }) {
  return [...tweets.values()].filter((t) => t.handle.toLowerCase() === String(handle).toLowerCase() && (!parentId || t.inReplyTo === String(parentId)));
}
// Our reply: same account, same visible text, replying to that post. Only
// a single match counts.
function findXReply(tweets, { text, handle, parentId, exclude = [] }) {
  const want = norm(text);
  return ourXReplies(tweets, { handle, parentId }).filter((t) => t.text === want && !exclude.includes(t.id));
}

let xHandleCache = '';
async function xHandle(page) {
  if (xHandleCache) return xHandleCache;
  if (!/^https:\/\/(x|twitter)\.com\//.test(page.url())) await page.goto('https://x.com/home', { waitUntil: 'commit', timeout: 45000 });
  const href = await page.locator('a[data-testid="AppTabBar_Profile_Link"]').getAttribute('href', { timeout: 30000 }).catch(() => '');
  xHandleCache = String(href || '').replace(/^\//, '');
  return xHandleCache;
}

// Loads one X post or reply and returns the tweets on it (TweetDetail).
async function xPageTweets(page, url) {
  const bodies = [];
  const onResponse = (r) => { if (/\/graphql\/[^/]+\/TweetDetail/.test(r.url())) r.json().then((b) => bodies.push(b)).catch(() => {}); };
  page.on('response', onResponse);
  try {
    await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
    await page.locator('article[data-testid="tweet"]').first().waitFor({ timeout: 25000 }).catch(() => {});
    for (let i = 0; i < 16 && !bodies.length; i += 1) await page.waitForTimeout(250);
    await page.waitForTimeout(500);
    const tweets = new Map();
    for (const b of bodies) xTweetsFromPayload(b, tweets);
    const missing = !tweets.size && /this (post|page) (is unavailable|doesn.t exist)|this post was deleted|hmm\.\.\.this page doesn.t exist/i.test(await page.locator('body').innerText().catch(() => ''));
    return { tweets, missing };
  } finally { page.off('response', onResponse); }
}

// ---- LinkedIn ----
const unescapeJson = (t) => String(t || '').replace(/\\"/g, '"');
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// A value stored directly under its key, e.g.
//   "id":"commentCount-urn:li:activity:1"}}},"value":{"$case":"intValue","intValue":3}
//   "id":"replyCountBinding-urn:li:comment:(...)"}},"namespace":"CommentReplyCount"},"value":{"$case":"intValue","intValue":0}
// Only that exact shape counts: some keys hold a computed expression instead
// (reactionsCount), and a loose match could pick up the next key's number.
const liValue = (idPattern, type) => new RegExp(`"id":"${idPattern}"\\}\\}(?:\\}|,"namespace":"[^"]*"\\})\\s*,"value":\\{"\\$case":"${type}","${type}":(\\d+|true|false)`, 'g');
function linkedInIntValue(text, id) {
  const m = liValue(escapeRe(id), 'intValue').exec(text);
  return m ? Number(m[1]) : null;
}
function linkedInReactionTypes(text, urn) {
  const types = {};
  for (const m of text.matchAll(liValue(`ReactionType_([A-Z_]+)_${escapeRe(urn)}`, 'intValue'))) if (!(m[1] in types)) types[m[1]] = Number(m[2]);
  return types;
}
// A post (urn:li:activity|ugcPost|share:<id>) in LinkedIn's page data.
function linkedInPostMetrics(rawText, urn) {
  const text = unescapeJson(rawText);
  const types = linkedInReactionTypes(text, urn);
  // Reactions: the sum of the per-type counts (reactionsCount is an expression).
  const likes = Object.keys(types).length ? Object.values(types).reduce((a, b) => a + b, 0) : null;
  const comments = linkedInIntValue(text, `commentCount-${urn}`);
  const reposts = linkedInIntValue(text, `repostCount-${urn}`);
  if (likes === null && comments === null) return null;
  return { likes, replies: comments, shares: reposts, views: null, extra: { reactionTypes: types } };
}
// One comment (urn:li:comment:(activity:X,Y)) in LinkedIn's page data.
function linkedInCommentMetrics(rawText, urn) {
  const text = unescapeJson(rawText);
  const types = linkedInReactionTypes(text, urn);
  const replies = linkedInIntValue(text, `replyCountBinding-${urn}`);
  if (!Object.keys(types).length && replies === null) return null;
  return { likes: Object.values(types).reduce((a, b) => a + b, 0), replies, shares: null, views: null, extra: { reactionTypes: types } };
}
const linkedInHidesComments = (rawText, postUrn) => {
  const m = liValue(escapeRe(`hasHiddenFilteredComments-${postUrn}`), 'booleanValue').exec(unescapeJson(rawText));
  return !!m && m[1] === 'true';
};

let linkedInProfileCache = '';
async function linkedInProfileId(page) {
  if (linkedInProfileCache) return linkedInProfileCache;
  await page.goto('https://www.linkedin.com/in/me/', { waitUntil: 'commit', timeout: 45000 });
  await page.waitForURL(/\/in\/(?!me\/)[^/]+\/?/, { timeout: 30000 }).catch(() => {});
  linkedInProfileCache = (/\/in\/([^/?#]+)/.exec(page.url()) || [])[1] || '';
  return linkedInProfileCache;
}

// Our comments on the open post page: the innermost comment element that
// holds the text (LinkedIn may shorten long comments, so its first 150
// characters) and whose author is our profile.
async function findLinkedInComments(page, { text, profile }) {
  return page.evaluate(({ head, profile }) => {
    const all = [...document.querySelectorAll('[id^="replaceableComment_urn:li:comment:"]')];
    const holding = all.filter((el) => (el.innerText || '').replace(/\s+/g, ' ').includes(head));
    const inner = holding.filter((el) => !holding.some((o) => o !== el && el.contains(o)));
    return inner.filter((el) => [...el.querySelectorAll('a[href*="/in/"]')].slice(0, 2).some((a) => (a.getAttribute('href') || '').includes(`/in/${profile}/`) || (a.getAttribute('href') || '').endsWith(`/in/${profile}`)))
      .map((el) => el.id.replace('replaceableComment_', ''));
  }, { head: norm(text).slice(0, 150), profile });
}
// All our comments on the open post page, each with its own text (replies
// inside it left out). The text also holds our name and headline, so it is
// only used to tell our comments apart, never saved.
async function ourLinkedInComments(page, { profile }) {
  return page.evaluate(({ profile }) => {
    const ours = (el) => [...el.querySelectorAll('a[href*="/in/"]')].slice(0, 2).some((a) => (a.getAttribute('href') || '').includes(`/in/${profile}/`) || (a.getAttribute('href') || '').endsWith(`/in/${profile}`));
    return [...document.querySelectorAll('[id^="replaceableComment_urn:li:comment:"]')].filter(ours).map((el) => {
      const copy = el.cloneNode(true);
      copy.querySelectorAll('[id^="replaceableComment_urn:li:comment:"]').forEach((n) => n.remove());
      return { id: el.id.replace('replaceableComment_', ''), text: (copy.textContent || '').replace(/\s+/g, ' ').trim() };
    });
  }, { profile });
}
const linkedInCommentUrl = (urn) => {
  const m = /^urn:li:comment:\((activity|ugcPost):(\d+),\d+\)$/.exec(urn);
  return m ? `https://www.linkedin.com/feed/update/urn:li:${m[1]}:${m[2]}/?commentUrn=${encodeURIComponent(urn)}` : '';
};
const isLinkedInPageData = (url) => /linkedin\.com\/(?:feed\/update\/|flagship-web\/(?:feed\/|rsc-action\/))/.test(url);

// ---- Reddit ----
let redditUserCache = '';
async function redditGet(page, path) {
  return page.evaluate(async (p) => {
    try { const r = await fetch(p, { credentials: 'include' }); return { status: r.status, body: r.ok ? await r.json() : null }; } catch (e) { return { status: 0, body: null }; }
  }, path);
}
async function redditUser(page) {
  if (redditUserCache) return redditUserCache;
  const me = await redditGet(page, '/api/me.json?raw_json=1');
  redditUserCache = (me.body && me.body.data && me.body.data.name) || '';
  return redditUserCache;
}
// Our comments in a thread's comment tree (also replies), with text and time.
function ourRedditComments(tree, { user }) {
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.kind === 't1' && node.data) {
      if (node.data.author === user) found.push({ id: node.data.name, url: `https://www.reddit.com${node.data.permalink}`, text: norm(node.data.body), at: node.data.created_utc ? node.data.created_utc * 1000 : null });
      walk(node.data.replies);
    } else if (node.data) walk(node.data.children);
  };
  walk(tree);
  return found;
}
// Our comment in a thread's comment tree: same account, same text.
function findRedditComments(tree, { text, user, exclude = [] }) {
  const want = norm(text);
  return ourRedditComments(tree, { user }).filter((c) => c.text === want && !exclude.includes(c.id)).map((c) => ({ id: c.id, url: c.url }));
}
// Direct replies to one comment, from /comments/<post>/_/<comment>.json.
function redditReplyCount(body) {
  const comment = body && body[1] && body[1].data && body[1].data.children && body[1].data.children[0];
  const replies = comment && comment.data && comment.data.replies && comment.data.replies.data ? comment.data.replies.data.children : [];
  return replies.reduce((n, c) => n + (c.kind === 't1' ? 1 : c.kind === 'more' ? Number(c.data && c.data.count) || 0 : 0), 0);
}
function redditItemMetrics(data) {
  const removed = data.removed_by_category || (data.name && data.name.startsWith('t1_') && (data.body === '[removed]' || data.body === '[deleted]')) || data.author === '[deleted]';
  return {
    gone: removed ? `removed (${data.removed_by_category || 'deleted'})` : '',
    metrics: { likes: toNumber(data.score), replies: data.name && data.name.startsWith('t3_') ? toNumber(data.num_comments) : null, shares: null, views: null, extra: data.name && data.name.startsWith('t3_') ? { upvoteRatio: data.upvote_ratio ?? null } : {} },
  };
}

// Our own profile page (comments or submitted posts), read in the page: the
// classic layout (old.reddit.com) first, the new one as a fallback. Runs in
// the browser, so it must not use anything from this file.
function readRedditProfilePage() {
  const num = (v) => { const n = Number(String(v == null ? '' : v).replace(/[^0-9-]/g, '')); return String(v == null ? '' : v).trim() !== '' && Number.isFinite(n) ? n : null; };
  const text = (el) => (el ? el.innerText || el.textContent || '' : '').replace(/\u00a0/g, ' ').trim();
  const items = [];
  for (const t of document.querySelectorAll('.thing[data-fullname]')) {
    const id = t.getAttribute('data-fullname') || '';
    if (!/^t[13]_/.test(id)) continue;
    // The page holds three copies of the score (as if we downvoted, did not vote, upvoted) and shows the one
    // matching our vote; our own comments and posts are upvoted by Reddit unless we took it back.
    const vote = t.querySelector('.midcol.likes, .entry.likes') ? 'likes' : t.querySelector('.midcol.dislikes, .entry.dislikes') ? 'dislikes' : 'unvoted';
    const scoreEl = t.querySelector(`.score.${vote}`) || t.querySelector('.score.unvoted');
    const time = t.querySelector('time[datetime]');
    items.push({
      id, score: num(t.getAttribute('data-score')) ?? num(scoreEl && (scoreEl.getAttribute('title') || scoreEl.textContent)),
      comments: id.startsWith('t3_') ? num(t.getAttribute('data-comments-count')) ?? num(text(t.querySelector('a.comments'))) : null,
      text: id.startsWith('t1_') ? text(t.querySelector('.usertext-body .md')) : text(t.querySelector('a.title')),
      permalink: t.getAttribute('data-permalink') || '', at: time ? Date.parse(time.getAttribute('datetime')) || null : null,
    });
  }
  if (!items.length) {
    for (const p of document.querySelectorAll('shreddit-post[id^="t3_"]')) {
      items.push({ id: p.id, score: num(p.getAttribute('score')), comments: num(p.getAttribute('comment-count')), text: p.getAttribute('post-title') || '',
        permalink: p.getAttribute('permalink') || '', at: Date.parse(p.getAttribute('created-timestamp') || '') || null });
    }
    for (const c of document.querySelectorAll('[thingid^="t1_"]')) {
      const link = c.querySelector('a[href*="/comments/"]');
      items.push({ id: c.getAttribute('thingid'), score: num(c.getAttribute('score')), comments: null, text: text(c.querySelector('[id$="-comment-rtjson-content"], .md, p')),
        permalink: c.getAttribute('permalink') || (link ? link.getAttribute('href') : '') || '', at: Date.parse(c.getAttribute('created') || '') || null });
    }
  }
  const user = text(document.querySelector('#header .user a, span.user a')) || '';
  return { items, user, url: location.href, title: document.title, things: document.querySelectorAll('.thing').length };
}
// One of our profile listings ('comments' or 'submitted'), newest first.
async function redditProfile(page, listing) {
  await page.goto(`https://old.reddit.com/user/me/${listing}/?sort=new&limit=100`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.waitForTimeout(1500);
  const read = await page.evaluate(readRedditProfilePage);
  if (!read.items.length) console.log(`[reddit profile] ${listing}: nothing read (url ${read.url}, title "${read.title}", ${read.things} things)`);
  return read;
}
// "[removed]", "[deleted]", "[ Removed by Reddit ]" and the like.
const removedText = (t) => /^\[\s*(removed|deleted)(\s+by\s+\w+)?\s*\]$/i.test(String(t || '').trim());
// Our profile lists our posts even after moderators removed them (only we see
// them), so each post is opened once: its page says so to its author.
function redditPostRemoved() {
  const t = (document.body ? document.body.innerText : '').replace(/\s+/g, ' ');
  const m = /(this post has been removed by the moderators of r\/\S+|removed by the moderators|removed by reddit|this post was deleted by the person who originally posted it|deleted by the author)/i.exec(t);
  return m ? m[1] : '';
}

// ---- collectors (one platform per worker) ----
// items: [{ key, kind: 'post'|'comment', externalId, pageUrl }]
// limit: page loads (LinkedIn, X) or API requests (Reddit) this job may use.
// Returns { results: [{ key, metrics?, source?, gone?, missing?, error? }], used }.
async function collectX(page, items, limit) {
  const results = [];
  let used = 0;
  for (const item of items) {
    if (used >= limit) break;
    const id = String(item.externalId).replace(/^x:/, '');
    used += 1;
    try {
      const { tweets, missing } = await xPageTweets(page, item.pageUrl);
      const t = tweets.get(id);
      if (t) results.push({ key: item.key, metrics: xMetrics(t), source: 'page_data', ...(item.kind === 'comment' ? { text: t.text } : {}) });
      else results.push({ key: item.key, missing: missing ? 'X says it is unavailable or deleted' : 'not in the page data' , gone: missing });
    } catch (e) { results.push({ key: item.key, error: String(e.message || e).split('\n')[0] }); }
  }
  return { results, used };
}

async function collectLinkedIn(page, items, limit) {
  const results = [];
  let used = 0;
  const groups = new Map();
  for (const item of items) { const g = groups.get(item.pageUrl) || []; g.push(item); groups.set(item.pageUrl, g); }
  for (const [pageUrl, group] of groups) {
    if (used + 1 > limit) break;
    used += 1;
    try {
      const capture = await captureResponses(page, isLinkedInPageData);
      let text = '';
      try {
        await page.goto(pageUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(4000);
        text = await capture.text();
      } finally { capture.stop(); }
      const postUrn = (/urn:li:(?:activity|ugcPost|share):\d+/.exec(pageUrl) || [])[0] || '';
      for (const item of group) {
        if (item.kind === 'post') {
          const m = linkedInPostMetrics(text, item.externalId) || (postUrn ? linkedInPostMetrics(text, postUrn) : null);
          if (!m) { results.push({ key: item.key, missing: 'post not in the page data' }); continue; }
          results.push({ key: item.key, metrics: m, source: 'page_data' });
        } else {
          const m = linkedInCommentMetrics(text, item.externalId);
          if (m) results.push({ key: item.key, metrics: m, source: 'page_data' });
          else results.push({ key: item.key, missing: postUrn && linkedInHidesComments(text, postUrn) ? 'LinkedIn hides this comment on the post' : 'comment not in the page data' });
        }
      }
    } catch (e) { for (const item of group) results.push({ key: item.key, error: String(e.message || e).split('\n')[0] }); }
  }
  return { results, used };
}

// Reddit: our profile pages, one for comments and one for posts (only the
// kinds asked for). An item older than the newest 100 is "missing".
async function collectReddit(page, items, limit) {
  const results = [];
  let used = 0;
  const found = new Map();
  for (const [kind, listing] of [['comment', 'comments'], ['post', 'submitted']]) {
    const wanted = items.filter((i) => i.kind === kind);
    if (!wanted.length) continue;
    if (used >= limit) { wanted.forEach((i) => results.push({ key: i.key, error: 'page limit reached' })); continue; }
    used += 1;
    try {
      const read = await redditProfile(page, listing);
      if (!read.items.length && !read.things) { wanted.forEach((i) => results.push({ key: i.key, error: /login/i.test(read.url) ? 'not signed in to Reddit' : 'could not read your Reddit profile page' })); continue; }
      for (const it of read.items) found.set(it.id, it);
    } catch (e) { wanted.forEach((i) => results.push({ key: i.key, error: String(e.message || e).split('\n')[0] })); }
  }
  for (const item of items) {
    if (results.some((r) => r.key === item.key)) continue;
    const it = found.get(item.externalId);
    if (!it) { results.push({ key: item.key, missing: `not among your newest 100 ${item.kind === 'post' ? 'posts' : 'comments'} on your Reddit profile` }); continue; }
    if (removedText(it.text)) { results.push({ key: item.key, gone: true, missing: 'removed or deleted' }); continue; }
    if (item.kind === 'post' && used < limit) {
      used += 1;
      try {
        await page.goto(`https://www.reddit.com/comments/${item.externalId.replace(/^t3_/, '')}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
        await page.waitForTimeout(1500);
        const why = await page.evaluate(redditPostRemoved);
        if (why) { results.push({ key: item.key, gone: true, missing: why.replace(/\.$/, '') }); continue; }
      } catch { /* the numbers from the profile still count */ }
    }
    results.push({
      key: item.key, source: 'profile_page',
      metrics: { likes: it.score, replies: item.kind === 'post' ? it.comments : null, shares: null, views: null, extra: {} },
      ...(item.kind === 'comment' && it.text ? { text: norm(it.text) } : {}),
    });
  }
  return { results, used };
}

// ---- finding a comment we have no ID for (posted by hand, or before IDs were saved) ----
// before: when it was marked posted; exclude: IDs of our other tracked
// comments. { found: 1, id, url, how, text? } only for a sure match (text:
// as it is on the site, X and Reddit only); otherwise the reason.
async function findComment(platform, page, { postUrl, text, after, before, exclude = [] }) {
  const answer = (r, used, toResult) => (r.match ? { found: 1, how: r.how, used, ...toResult(r.match) } : { found: 0, reason: r.reason, used });
  if (platform === 'x') {
    const handle = await xHandle(page);
    const parentId = (/\/status\/(\d+)/.exec(postUrl) || [])[1];
    const { tweets } = await xPageTweets(page, postUrl);
    const r = pickOurComment(ourXReplies(tweets, { handle, parentId }).map((t) => ({ id: `x:${t.id}`, text: t.text, at: t.at })), { text, after, before, exclude });
    return answer(r, 2, (m) => ({ id: m.id, url: `https://x.com/${handle}/status/${m.id.replace(/^x:/, '')}`, text: m.text }));
  }
  if (platform === 'linkedin') {
    const profile = await linkedInProfileId(page);
    const capture = await captureResponses(page, isLinkedInPageData);
    let data = '';
    try {
      await page.goto(postUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      await page.waitForTimeout(4000);
      data = await capture.text();
    } finally { capture.stop(); }
    const head = norm(text).slice(0, 150);
    const r = pickOurComment(await ourLinkedInComments(page, { profile }), { text, exclude, isExact: (c) => c.text.includes(head) });
    const postUrn = (/urn:li:(?:activity|ugcPost|share):\d+/.exec(postUrl) || [])[0] || '';
    if (!r.match && /not found/.test(r.reason) && postUrn && linkedInHidesComments(data, postUrn)) r.reason = 'LinkedIn hides this comment on the post';
    return answer(r, 2, (m) => ({ id: m.id, url: linkedInCommentUrl(m.id) }));
  }
  // Reddit: our comments on this post, from our profile's comments page (D10).
  const post = (/\/comments\/([a-z0-9]+)/i.exec(postUrl) || [])[1];
  if (!post) return { found: 0, reason: 'not a Reddit post link', used: 0 };
  const read = await redditProfile(page, 'comments');
  if (!read.items.length && !read.things) return { found: 0, reason: /login/i.test(read.url) ? 'not signed in to Reddit' : 'could not read your Reddit profile page', used: 1 };
  const ours = read.items.filter((c) => c.id.startsWith('t1_') && new RegExp(`/comments/${post}(/|$)`, 'i').test(c.permalink) && !removedText(c.text))
    .map((c) => ({ id: c.id, url: c.permalink.startsWith('http') ? c.permalink : `https://www.reddit.com${c.permalink}`, text: norm(c.text), at: c.at }));
  const r = pickOurComment(ours, { text, after, before, exclude });
  return answer(r, 1, (m) => ({ id: m.id, url: m.url, text: m.text }));
}

// ---- our own history, for the writing style (T07) ----
// Read-only, only when the person asks: their latest posts and comments, at
// most `perKind` of each. No date filter: a read that found nothing must not
// hide older posts from the next one; ones already kept are skipped by ID. Reddit: its API (3 requests). X: their
// profile's replies tab (one page, a few scrolls). LinkedIn: their profile's
// Posts and Comments activity pages (one page each, a few scrolls; LinkedIn
// shows no exact dates there, so every item read is kept and duplicates are
// skipped by their ID).
// Returns { items: [{ id, kind, text, at }], used, seen } (seen: what the
// platform sent, to tell an empty account from a page that changed).
const LINKEDIN_POSTS = 'a[href*="urn:li:activity:"], a[href*="urn:li:ugcPost:"], a[href*="urn:li:share:"], a[href*="/feed/update/"], a[href*="/posts/"], [data-urn^="urn:li:activity:"]';
const LINKEDIN_COMMENTS = '[id^="replaceableComment_urn:li:comment:"], article.comments-comment-entity, article.comments-comment-item';
// The newest `n` posts and the newest `n` comments (items in page order when there are no dates).
function newestPerKind(items, n) {
  const sorted = items.some((i) => i.at) ? [...items].sort((a, b) => (b.at || 0) - (a.at || 0)) : items;
  const keep = new Set([...sorted.filter((i) => i.kind === 'post').slice(0, n), ...sorted.filter((i) => i.kind === 'comment').slice(0, n)]);
  return sorted.filter((i) => keep.has(i));
}
// kinds: which to read (posts only skips the X Replies tab and the LinkedIn Comments page).
async function readOwnHistory(platform, page, { perKind = 10, kinds = ['post', 'comment'] } = {}) {
  if (platform === 'reddit') {
    await page.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const user = await redditUser(page);
    if (!user) throw new Error('Not signed in to Reddit.');
    const [comments, posts] = await Promise.all([
      redditGet(page, `/user/${encodeURIComponent(user)}/comments.json?raw_json=1&sort=new&limit=${Math.min(100, perKind)}`),
      redditGet(page, `/user/${encodeURIComponent(user)}/submitted.json?raw_json=1&sort=new&limit=${Math.min(100, perKind)}`),
    ]);
    const items = [];
    for (const c of (comments.body && comments.body.data && comments.body.data.children) || []) {
      const d = c.data || {};
      if (d.body && d.body !== '[deleted]' && d.body !== '[removed]') items.push({ id: d.name, kind: 'comment', text: d.body, at: d.created_utc ? d.created_utc * 1000 : null });
    }
    for (const c of (posts.body && posts.body.data && posts.body.data.children) || []) {
      const d = c.data || {};
      const text = [d.title, d.is_self ? d.selftext : ''].filter(Boolean).join('\n');
      if (text && d.selftext !== '[deleted]' && d.selftext !== '[removed]') items.push({ id: d.name, kind: 'post', text, at: d.created_utc ? d.created_utc * 1000 : null });
    }
    const all = [...((comments.body && comments.body.data && comments.body.data.children) || []), ...((posts.body && posts.body.data && posts.body.data.children) || [])].length;
    return { items: newestPerKind(items, perKind), used: 3, seen: { answers: [comments.status, posts.status].join(' '), items: all, ours: items.length } };
  }
  if (platform === 'x') {
    // From the page itself (X's own data is used too when it comes): the
    // profile tab holds our posts, the Replies tab our posts and replies.
    // X drops posts that scroll out of view, so each pass is collected.
    const handle = await xHandle(page);
    if (!handle) throw new Error('Not signed in to X.');
    const bodies = [];
    const onResponse = (r) => { if (/\/graphql\/[^/]+\/(UserTweetsAndReplies|UserTweets)\b/.test(r.url())) r.json().then((b) => bodies.push(b)).catch(() => {}); };
    page.on('response', onResponse);
    const shown = {};
    const fromPage = async (tab) => {
      const found = new Map();
      await page.goto(`https://x.com/${handle}${tab === 'posts' ? '' : '/with_replies'}`, { waitUntil: 'commit', timeout: 45000 });
      await page.locator('article[data-testid="tweet"]').first().waitFor({ timeout: 25000 }).catch(() => {});
      for (let pass = 0; pass < 4; pass += 1) {
        for (const t of await page.evaluate(xOwnArticles, handle)) if (!found.has(t.id)) found.set(t.id, t);
        if (pass < 3) { await page.mouse.wheel(0, 2500); await page.waitForTimeout(1500); }
      }
      shown[tab] = found.size;
      return found;
    };
    let posts, all;
    try {
      posts = await fromPage('posts');
      all = kinds.includes('comment') ? await fromPage('replies') : new Map();
    } finally { page.off('response', onResponse); }
    const tweets = new Map();
    for (const b of bodies) xTweetsFromPayload(b, tweets);
    const byId = new Map();
    for (const [id, t] of [...posts, ...all]) byId.set(id, { id: `x:${id}`, kind: posts.has(id) ? 'post' : 'comment', text: t.text, at: t.at });
    // X's own data, when it came: the full text (no "Show more"), and whether it is a reply.
    for (const t of tweets.values()) {
      if (t.handle.toLowerCase() !== handle.toLowerCase() || !t.text || /^RT @/.test(t.text)) continue;
      byId.set(t.id, { id: `x:${t.id}`, kind: t.inReplyTo ? 'comment' : 'post', text: t.text, at: t.at });
    }
    const items = [...byId.values()];
    return { items: newestPerKind(items.filter((i) => kinds.includes(i.kind)), perKind), used: kinds.includes('comment') ? 3 : 2, seen: { handle, answers: bodies.length, fromData: tweets.size, onPosts: shown.posts, onReplies: shown.replies, ours: items.length } };
  }
  if (platform === 'linkedin') {
    const profile = await linkedInProfileId(page);
    if (!profile) throw new Error('Not signed in to LinkedIn.');
    const items = [];
    const seen = { profile };
    let used = 1;
    // Posts: the Posts tab, or (when it shows nothing, as on some accounts) All activity.
    for (const [kind, tab] of [['post', 'shares'], ['post', 'all'], ['comment', 'comments']]) {
      if (!kinds.includes(kind) || (tab === 'all' && items.some((i) => i.kind === 'post'))) continue;
      used += 1;
      await page.goto(`https://www.linkedin.com/in/${encodeURIComponent(profile)}/recent-activity/${tab}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
      // The page first shows a loading skeleton: wait (up to 20 s) for the first post or comment.
      const wanted = kind === 'post' ? LINKEDIN_POSTS : LINKEDIN_COMMENTS;
      const started = Date.now();
      await page.waitForFunction((sel) => !!document.querySelector(sel), wanted, { timeout: 20000 }).catch(() => {});
      seen[`${tab}Wait`] = Math.round((Date.now() - started) / 1000);
      await page.waitForTimeout(1500);
      for (let i = 0; i < 2; i += 1) { await page.mouse.wheel(0, 2500); await page.waitForTimeout(1500); }
      const found = await page.evaluate(linkedInOwnActivity, { kind, profile });
      seen[tab] = found.seen;
      items.push(...found.items.map((i) => ({ ...i, kind })));
    }
    return { items: newestPerKind(items, perKind), used, seen };
  }
  throw new Error(`Reading your history is not available for ${platform}.`);
}

// ---- finding posts we published by hand (Copy & open, T14) ----
// wants: [{ key, text, before }] (before: when it was marked posted); exclude:
// IDs of our posts already tracked. Our latest posts are read once (profile
// page, posts only) and each wanted post is matched like a comment: same text,
// else the only one left, else the clearly closest. LinkedIn shows long posts
// cut off ("…see more"), so closeness counts either way: most of the wanted
// text in the post, or most of the post's visible text in the wanted one.
const eitherWay = (want, text) => Math.max(closeness(want, text), closeness(text, want));
async function findOwnPosts(platform, page, { wants = [], exclude = [] } = {}) {
  const read = await readOwnHistory(platform, page, { perKind: 20, kinds: ['post'] });
  const handle = read.seen && read.seen.handle;
  const urlOf = (id) => (platform === 'x' ? `https://x.com/${handle}/status/${String(id).replace(/^x:/, '')}` : `https://www.linkedin.com/feed/update/${id}/`);
  const candidates = read.items.filter((i) => i.kind === 'post' && i.id).map((i) => ({ id: i.id, text: i.text, at: i.at }));
  const taken = [...exclude];
  const results = [];
  for (const w of wants) {
    const r = pickOurComment(candidates, { text: w.text, after: w.after, before: w.before, exclude: taken, score: eitherWay, isExact: (c) => norm(c.text) === norm(w.text) || (norm(c.text).length >= 40 && norm(w.text).startsWith(norm(c.text).replace(/\s*….*$/, ''))) });
    if (r.match) { taken.push(r.match.id); results.push({ key: w.key, found: 1, id: r.match.id, url: urlOf(r.match.id), how: r.how }); }
    else results.push({ key: w.key, found: 0, reason: r.reason === 'not found on the post' ? 'not found among your latest posts' : r.reason.replace('comment of ours on the post', 'post of yours').replace('comment with', 'post with') });
  }
  return { results, used: read.used, seen: { ...read.seen, candidates: candidates.length } };
}

// Runs in an X profile page: our own posts and replies shown there (others'
// posts and our reposts of them are skipped: their link names another account).
function xOwnArticles(handle) {
  return [...document.querySelectorAll('article[data-testid="tweet"]')].map((article) => {
    const time = article.querySelector('time');
    const link = time && time.closest('a[href*="/status/"]');
    const text = article.querySelector('[data-testid="tweetText"]');
    if (!link || !text) return null;
    const m = /^\/([^/]+)\/status\/(\d+)/.exec(new URL(link.getAttribute('href'), 'https://x.com').pathname);
    if (!m || m[1].toLowerCase() !== String(handle).toLowerCase()) return null;
    return { id: m[2], text: (text.innerText || '').trim(), at: Date.parse(time.getAttribute('datetime') || '') || null };
  }).filter((t) => t && t.text);
}

// Runs in the LinkedIn activity page: our posts (Posts tab) or our comments
// (Comments tab) with their own text, never the posts we commented on.
// LinkedIn renames its classes, so the text is found by shape: the longest
// block of text in the item that is not inside a profile link (the name and
// headline are) or a nested comment. seen: what the page held; when nothing
// is read, `shape` keeps the item's layout (tags and classes, text replaced
// by its length, so none of the person's words) to fix the reader.
function linkedInOwnActivity({ kind, profile }) {
  const clean = (t) => String(t || '').replace(/\u00a0/g, ' ').replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').replace(/…\s*(see more|more)\s*$/i, '').trim();
  const isOurs = (a) => { const h = a.getAttribute('href') || ''; return h.includes(`/in/${profile}/`) || h.endsWith(`/in/${profile}`) || h.includes(`/in/${profile}?`); };
  const ours = (el) => [...el.querySelectorAll('a[href*="/in/"]')].slice(0, 3).some(isOurs);
  const NESTED = '[id^="replaceableComment_urn:li:comment:"], article.comments-comment-entity, article.comments-comment-item';
  // The smallest elements holding a block of text; the longest one wins.
  const mainText = (root, skipHidden = true) => {
    let best = '';
    for (const el of root.querySelectorAll('span, p, div')) {
      if (el.closest(skipHidden ? 'a[href*="/in/"], button, time, [aria-hidden="true"]' : 'a[href*="/in/"], button, time')) continue;
      const inner = el.closest(NESTED);
      if (inner && inner !== root && root.contains(inner)) continue;
      const text = clean(el.innerText);
      if (text.length < 15 || text.length <= best.length) continue;
      const child = [...el.children].find((c) => clean(c.innerText).length >= 0.9 * text.length);
      if (!child) best = text;
    }
    // Some text is marked aria-hidden (shown, but read out from a copy): try again with it.
    return best || (skipHidden ? mainText(root, false) : '');
  };
  const shape = (el, depth = 7) => {
    let out = '';
    const walk = (n, d) => {
      if (out.length > 6000) return;
      if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) out += `"${t.length}"`; return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|SVG|CODE|NOSCRIPT|svg)$/.test(n.tagName) || /skeleton|toast|loader|loading/i.test(n.getAttribute('class') || '')) return;
      const cls = (n.getAttribute('class') || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      const attrs = ['dir', 'data-view-name', 'role'].filter((x) => n.hasAttribute(x)).map((x) => `[${x}=${n.getAttribute(x)}]`).join('');
      out += `<${n.tagName.toLowerCase()}${cls ? '.' + cls : ''}${n.id ? '#' + n.id.slice(0, 40) : ''}${attrs}`;
      if (d < depth) { out += '>'; for (const c of n.childNodes) walk(c, d + 1); out += '</>'; } else out += '/>';
    };
    walk(el, 0);
    return out;
  };
  if (kind === 'post') {
    const urnOf = (href) => { const m = /urn:li:(?:activity|ugcPost|share):(\d+)|-(?:activity|ugcPost|share)-(\d+)/.exec(href || ''); return m ? (m[1] || m[2]) : ''; };
    let containers = [...document.querySelectorAll('[data-urn^="urn:li:activity:"]')].map((el) => ({ el, id: el.getAttribute('data-urn') }));
    if (!containers.length) {
      // By the post links: the largest element around a link that holds no other post.
      const byId = new Map();
      for (const a of document.querySelectorAll('a[href*="urn:li:"], a[href*="/posts/"], a[href*="/feed/update/"]')) {
        const id = urnOf(a.getAttribute('href'));
        if (!id || byId.has(id)) continue;
        let box = a;
        for (let up = box.parentElement; up && up !== document.body; up = up.parentElement) {
          const others = [...up.querySelectorAll('a[href*="urn:li:"], a[href*="/posts/"], a[href*="/feed/update/"]')].some((x) => { const o = urnOf(x.getAttribute('href')); return o && o !== id; });
          if (others) break;
          box = up;
        }
        byId.set(id, box);
      }
      containers = [...byId].map(([id, el]) => ({ el, id: `urn:li:activity:${id}` }));
    }
    const items = [];
    for (const { el, id } of containers) {
      // Ours only (All activity also lists posts we liked, reposted or commented on).
      const head = clean(el.innerText).slice(0, 200);
      if (/\b(reposted|liked|commented on|celebrates|loves|finds this|supports|replied)\b/i.test(head) || !ours(el)) continue;
      const text = mainText(el);
      if (text) items.push({ id, text, at: null });
    }
    const seen = { updates: containers.length, withText: items.length };
    if (!items.length) seen.shape = shape(containers[0] ? containers[0].el : (document.querySelector('main') || document.querySelector('.scaffold-finite-scroll, .scaffold-layout__main, .application-outlet') || document.body), containers[0] ? 9 : 8);
    return { items, seen };
  }
  const comments = [...document.querySelectorAll(NESTED)];
  const mine = comments.filter((c) => ours(c) && !comments.some((o) => o !== c && c.contains(o) && ours(o)));
  const items = [];
  for (const c of mine) {
    const text = mainText(c);
    const id = (c.id || '').replace('replaceableComment_', '') || c.getAttribute('data-id') || '';
    if (text) items.push({ id: id || null, text, at: null });
  }
  const seen = { comments: comments.length, ours: mine.length, withText: items.length };
  if (!items.length && mine[0]) seen.shape = shape(mine[0], 10);
  return { items, seen };
}

module.exports = {
  readOwnHistory, findOwnPosts, eitherWay, redditPostRemoved, removedText, linkedInOwnActivity, xOwnArticles,
  captureResponses, closeness, pickOurComment, xVisibleText, xTweetsFromPayload, xMetrics, ourXReplies, findXReply, xHandle, xPageTweets,
  linkedInPostMetrics, linkedInCommentMetrics, linkedInHidesComments, linkedInProfileId, findLinkedInComments, ourLinkedInComments, linkedInCommentUrl, isLinkedInPageData,
  redditGet, redditUser, ourRedditComments, findRedditComments, redditReplyCount, redditItemMetrics,
  collectX, collectLinkedIn, collectReddit, findComment, norm, readRedditProfilePage,
};
