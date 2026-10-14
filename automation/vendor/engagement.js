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
//   Reddit   its API: one request for up to 100 posts and comments (score,
//            comments, upvote ratio), and one per comment for its replies.
//            Reddit gives a net score (no separate likes) and no views or
//            shares.
//
// Our comments are found by exact text and our own account, and only when
// exactly one comment matches (see find* below); never by guessing.

const norm = (s) => String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
const toNumber = (v) => {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(String(v).replace(/,/g, ''));
  return Number.isFinite(n) ? n : null;
};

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
    out.set(String(payload.rest_id), {
      id: String(payload.rest_id), handle, text: xVisibleText(legacy, note && note.text), inReplyTo: String(legacy.in_reply_to_status_id_str || ''),
      likes: toNumber(legacy.favorite_count), replies: toNumber(legacy.reply_count), reposts: toNumber(legacy.retweet_count),
      quotes: toNumber(legacy.quote_count), bookmarks: toNumber(legacy.bookmark_count), views,
    });
  }
  for (const v of Object.values(payload)) xTweetsFromPayload(v, out, seen);
  return out;
}

const xMetrics = (t) => ({ likes: t.likes, replies: t.replies, shares: t.reposts, views: t.views, extra: { quotes: t.quotes, bookmarks: t.bookmarks } });

// Our reply: same account, same visible text, replying to that post. Only
// a single match counts.
function findXReply(tweets, { text, handle, parentId, exclude = [] }) {
  const want = norm(text);
  return [...tweets.values()].filter((t) => t.handle.toLowerCase() === String(handle).toLowerCase()
    && t.text === want && (!parentId || t.inReplyTo === String(parentId)) && !exclude.includes(t.id));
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
// Our comment in a thread's comment tree: same account, same text.
function findRedditComments(tree, { text, user, exclude = [] }) {
  const want = norm(text);
  const found = [];
  const walk = (node) => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) { node.forEach(walk); return; }
    if (node.kind === 't1' && node.data) {
      if (node.data.author === user && norm(node.data.body) === want && !exclude.includes(node.data.name)) found.push({ id: node.data.name, url: `https://www.reddit.com${node.data.permalink}` });
      walk(node.data.replies);
    } else if (node.data) walk(node.data.children);
  };
  walk(tree);
  return found;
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
      if (t) results.push({ key: item.key, metrics: xMetrics(t), source: 'page_data' });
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

async function collectReddit(page, items, limit) {
  const results = [];
  let used = 1;
  await page.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  const byId = new Map(items.map((i) => [i.externalId, i]));
  const info = new Map();
  const ids = [...byId.keys()];
  for (let i = 0; i < ids.length && used < limit; i += 100) {
    used += 1;
    const r = await redditGet(page, `/api/info.json?raw_json=1&id=${ids.slice(i, i + 100).join(',')}`);
    if (!r.body) { ids.slice(i, i + 100).forEach((id) => results.push({ key: byId.get(id).key, error: `Reddit answered HTTP ${r.status}` })); continue; }
    for (const child of (r.body.data && r.body.data.children) || []) info.set(child.data.name, child.data);
  }
  for (const [id, item] of byId) {
    if (results.some((r) => r.key === item.key)) continue;
    const data = info.get(id);
    if (!data) { results.push({ key: item.key, missing: 'Reddit did not return it' }); continue; }
    const { gone, metrics } = redditItemMetrics(data);
    if (gone) { results.push({ key: item.key, gone: true, missing: gone }); continue; }
    if (item.kind === 'comment') {
      if (used >= limit) { results.push({ key: item.key, error: 'request limit reached' }); continue; }
      used += 1;
      const post = String(data.link_id || '').replace(/^t3_/, '');
      const thread = await redditGet(page, `/comments/${post}/_/${id.replace(/^t1_/, '')}.json?raw_json=1&depth=2&limit=100`);
      metrics.replies = thread.body ? redditReplyCount(thread.body) : null;
    }
    results.push({ key: item.key, metrics, source: 'api' });
  }
  return { results, used };
}

// ---- finding an older comment (posted before IDs were saved) ----
// { found: 1, id, url } only for exactly one match; otherwise the reason.
async function findComment(platform, page, { postUrl, text }) {
  if (platform === 'x') {
    const handle = await xHandle(page);
    const parentId = (/\/status\/(\d+)/.exec(postUrl) || [])[1];
    const { tweets } = await xPageTweets(page, postUrl);
    const m = findXReply(tweets, { text, handle, parentId });
    return m.length === 1 ? { found: 1, id: `x:${m[0].id}`, url: `https://x.com/${handle}/status/${m[0].id}`, used: 2 } : { found: m.length, reason: m.length ? 'more than one reply with this text' : 'not found on the post', used: 2 };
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
    const urns = await findLinkedInComments(page, { text, profile });
    const postUrn = (/urn:li:(?:activity|ugcPost|share):\d+/.exec(postUrl) || [])[0] || '';
    if (urns.length === 1) return { found: 1, id: urns[0], url: linkedInCommentUrl(urns[0]), used: 2 };
    return { found: urns.length, reason: urns.length ? 'more than one comment with this text' : postUrn && linkedInHidesComments(data, postUrn) ? 'LinkedIn hides this comment on the post' : 'not found on the post', used: 2 };
  }
  await page.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 45000 });
  const user = await redditUser(page);
  const post = (/\/comments\/([a-z0-9]+)/i.exec(postUrl) || [])[1];
  if (!user || !post) return { found: 0, reason: !user ? 'not signed in to Reddit' : 'not a Reddit post link', used: 2 };
  const tree = await redditGet(page, `/comments/${post}.json?raw_json=1&limit=500&sort=new`);
  const m = findRedditComments(tree.body, { text, user });
  return m.length === 1 ? { found: 1, id: m[0].id, url: m[0].url, used: 3 } : { found: m.length, reason: m.length ? 'more than one comment with this text' : 'not found in the thread', used: 3 };
}

module.exports = {
  captureResponses, xVisibleText, xTweetsFromPayload, xMetrics, findXReply, xHandle, xPageTweets,
  linkedInPostMetrics, linkedInCommentMetrics, linkedInHidesComments, linkedInProfileId, findLinkedInComments, linkedInCommentUrl, isLinkedInPageData,
  redditGet, redditUser, findRedditComments, redditReplyCount, redditItemMetrics,
  collectX, collectLinkedIn, collectReddit, findComment, norm,
};
