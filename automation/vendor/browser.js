// Signed-in browser implementation shared by the Social Review Queue.  This is
// the LinkedIn/Reddit POC moved into the application (no RapidAPI or OAuth
// posting is used on these paths).
const fs = require('fs');
const path = require('path');
const { strictRelevance } = require('./relevance');
const engagement = require('./engagement');

const statePath = process.env.SOCIAL_SESSION_STATE || path.join(__dirname, '..', 'data', '.social-session.json');
let playwright;
let context;
let chrome;
let ownsBrowser = false;
const interactivePages = new Map();

function getPlaywright() {
  if (!playwright) playwright = require('playwright');
  return playwright;
}
function cdpEndpoint() {
  const value = process.env.SOCIAL_CDP_URL;
  if (!value) return '';
  let parsed;
  try { parsed = new URL(value); } catch (e) { throw new Error('SOCIAL_CDP_URL is not a valid URL.'); }
  const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(parsed.hostname);
  if (process.env.NODE_ENV === 'production' && !loopback) {
    throw new Error('SOCIAL_CDP_URL must use a loopback address in production.');
  }
  return parsed.toString();
}
function clear(disconnected) {
  if (disconnected && chrome && chrome !== disconnected) return;
  context = undefined; chrome = undefined; ownsBrowser = false; interactivePages.clear();
}
async function closeCdpPageTargets(endpoint, fetchImpl = fetch) {
  const response = await fetchImpl(new URL('/json/list', endpoint));
  if (!response.ok) throw new Error(`CDP target list returned HTTP ${response.status}.`);
  const targets = await response.json();
  let closed = 0;
  for (const target of Array.isArray(targets) ? targets : []) {
    if (!target || target.type !== 'page' || !target.id) continue;
    const close = await fetchImpl(new URL(`/json/close/${encodeURIComponent(target.id)}`, endpoint));
    if (close.ok) closed += 1;
  }
  return closed;
}
async function connectOverCdp(chromium, endpoint, cleanup = closeCdpPageTargets) {
  try {
    return await chromium.connectOverCDP(endpoint, { timeout: 30000 });
  } catch (error) {
    if (!/Timeout \d+ms exceeded/i.test(String(error && error.message))) throw error;
    // Playwright initializes every existing page before resolving the browser
    // connection. One hung social tab can therefore block Reddit, LinkedIn and
    // X at once even though the CDP WebSocket itself is healthy. The browser is
    // dedicated to social automation, and its profile persists authentication,
    // so close page targets and make one bounded recovery attempt.
    let closed = 0;
    try { closed = await cleanup(endpoint); } catch (cleanupError) { /* preserve the original timeout */ }
    if (!closed) throw error;
    await new Promise((resolve) => setTimeout(resolve, 250));
    return chromium.connectOverCDP(endpoint, { timeout: 30000 });
  }
}
async function browser() {
  if (context && chrome && chrome.isConnected()) return context;
  clear();
  const { chromium } = getPlaywright();
  const endpoint = cdpEndpoint();
  if (endpoint) {
    chrome = await connectOverCdp(chromium, endpoint);
    context = chrome.contexts()[0];
    if (!context) throw new Error('No browser context was available at SOCIAL_CDP_URL.');
  } else {
    chrome = await chromium.launch({ headless: process.env.HEADLESS === 'true', channel: process.env.BROWSER_CHANNEL || 'chrome' });
    context = await chrome.newContext({ ...(fs.existsSync(statePath) ? { storageState: statePath } : {}), viewport: { width: 1440, height: 1000 } });
    ownsBrowser = true;
  }
  chrome.once('disconnected', () => clear(chrome));
  return context;
}
async function status() {
  let endpoint;
  try { endpoint = cdpEndpoint(); } catch (error) {
    return { configured: true, reachable: false, error: error.message };
  }
  if (!endpoint) return { configured: false, reachable: false, error: 'SOCIAL_CDP_URL is not configured.' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 2000);
  try {
    const versionUrl = new URL('/json/version', endpoint);
    const response = await fetch(versionUrl, { signal: controller.signal });
    if (!response.ok) throw new Error(`CDP returned HTTP ${response.status}.`);
    const body = await response.json();
    return { configured: true, reachable: true, browser: String(body.Browser || '') };
  } catch (error) {
    const message = error && error.name === 'AbortError' ? 'CDP did not respond within two seconds.' : String(error.message || error);
    return { configured: true, reachable: false, error: message };
  } finally {
    clearTimeout(timer);
  }
}
function connectionsFromCookies(cookies, nowSeconds = Date.now() / 1000) {
  const current = (cookies || []).filter((cookie) => cookie
    && (cookie.expires === -1 || !cookie.expires || cookie.expires > nowSeconds));
  const has = (domain, names) => current.some((cookie) => {
    const cookieDomain = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
    return (cookieDomain === domain || cookieDomain.endsWith(`.${domain}`)) && names.includes(cookie.name);
  });
  return {
    linkedin: has('linkedin.com', ['li_at']),
    reddit: has('reddit.com', ['reddit_session', 'token_v2']),
    x: has('x.com', ['auth_token']) || has('twitter.com', ['auth_token']),
  };
}
function redditSessionFromHtml(html) {
  return /<shreddit-app\b[^>]*\buser-logged-in\s*=\s*["']true["']/i.test(String(html || ''));
}
async function verifyConnection(platform, existingContext) {
  const ctx = existingContext || await browser();
  if (platform === 'reddit') {
    // /api/v1/me is OAuth-oriented. With a valid first-party browser session
    // Reddit can return HTTP 200 containing only feature flags, which looks
    // anonymous to that endpoint. The homepage renders this attribute from
    // the actual browser session and is the same state Reddit's UI trusts.
    const response = await ctx.request.get('https://www.reddit.com/', { timeout: 15000 });
    if (!response.ok()) return false;
    return redditSessionFromHtml(await response.text());
  }
  if (platform === 'linkedin') {
    // JSESSIONID doubles as the CSRF token. It is a session-only cookie, so a
    // profile reopened after Chrome quit has li_at but no JSESSIONID and the
    // API answers 403 "CSRF check failed". Loading a page issues a fresh one.
    let cookies = await ctx.cookies(['https://www.linkedin.com']);
    if (!cookies.some((cookie) => cookie.name === 'JSESSIONID')) {
      await ctx.request.get('https://www.linkedin.com/feed/', { timeout: 15000 }).catch(() => {});
      cookies = await ctx.cookies(['https://www.linkedin.com']);
    }
    const jsession = cookies.find((cookie) => cookie.name === 'JSESSIONID');
    const response = await ctx.request.get('https://www.linkedin.com/voyager/api/me', {
      headers: {
        accept: 'application/vnd.linkedin.normalized+json+2.1',
        ...(jsession ? { 'csrf-token': String(jsession.value || '').replace(/^"|"$/g, '') } : {}),
        'x-restli-protocol-version': '2.0.0',
      },
      timeout: 15000,
    });
    if (!response.ok()) return false;
    const account = await response.json().catch(() => null);
    return !!(account && (account.data || (Array.isArray(account.included) && account.included.length)));
  }
  if (platform === 'x') {
    const page = await ctx.newPage();
    try {
      await page.goto('https://x.com/home', { waitUntil: 'domcontentloaded', timeout: 30000 });
      const account = page.locator('[data-testid="SideNav_AccountSwitcher_Button"]').first();
      await account.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
      const path = new URL(page.url()).pathname;
      return path === '/home' && await account.isVisible().catch(() => false);
    } finally {
      await page.close().catch(() => {});
    }
  }
  return false;
}
async function verifiedConnections(cookies, verifier = verifyConnection, nowSeconds = Date.now() / 1000) {
  const candidates = connectionsFromCookies(cookies, nowSeconds);
  const entries = await Promise.all(Object.keys(candidates).map(async (platform) => {
    // Reddit's first-party session can remain valid while its browser cookie
    // set changes (or a token_v2 cookie expires). Its authenticated /me
    // response is authoritative, so do not reject it on cookie names alone.
    if (platform !== 'reddit' && !candidates[platform]) return [platform, false];
    try { return [platform, await verifier(platform) === true]; }
    catch (e) { return [platform, false]; }
  }));
  return Object.fromEntries(entries);
}
async function connectionStatus(existingContext, verifier = verifyConnection, nowSeconds = Date.now() / 1000) {
  const ctx = existingContext || await browser();
  const cookies = await ctx.cookies(['https://www.linkedin.com', 'https://www.reddit.com', 'https://x.com', 'https://twitter.com']);
  const candidates = connectionsFromCookies(cookies, nowSeconds);
  // Cookie presence is only a cheap candidate check. Reddit in particular can
  // leave reddit_session/token_v2 behind after the server has invalidated the
  // login, so keep live verification for platforms where it is non-visual.
  // X live verification is different: it must open a rendered x.com page.
  // Availability is requested during every app render, so doing that here
  // creates visible tabs just to paint a connection badge. Use the unexpired
  // auth cookie for display status; connect, discovery and posting still call
  // verifyConnection('x') directly before performing any meaningful action.
  return verifiedConnections(cookies, (platform) => (
    platform === 'x' ? candidates.x : verifier(platform, ctx)
  ), nowSeconds);
}
function platformFromUrl(value) {
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    if (hostname === 'linkedin.com' || hostname.endsWith('.linkedin.com')) return 'linkedin';
    if (hostname === 'reddit.com' || hostname.endsWith('.reddit.com')) return 'reddit';
    if (hostname === 'x.com' || hostname.endsWith('.x.com') || hostname === 'twitter.com' || hostname.endsWith('.twitter.com')) return 'x';
  } catch (e) {}
  return '';
}
async function interactivePage(ctx, platform) {
  const matches = ctx.pages().filter((page) => !page.isClosed() && platformFromUrl(page.url()) === platform);
  let keeper = interactivePages.get(platform);
  if (!keeper || keeper.isClosed() || !matches.includes(keeper)) keeper = matches[0];
  if (!keeper) keeper = await ctx.newPage();
  interactivePages.set(platform, keeper);
  for (const page of matches) {
    if (page !== keeper) await page.close().catch(() => {});
  }
  return keeper;
}
async function cleanupPersistentPages() {
  const ctx = await browser();
  const closed = {};
  for (const platform of ['linkedin', 'reddit', 'x']) {
    const matches = ctx.pages().filter((page) => !page.isClosed() && platformFromUrl(page.url()) === platform);
    if (!matches.length) continue;
    closed[platform] = 0;
    for (const page of matches) {
      if (await page.close().then(() => true).catch(() => false)) closed[platform] += 1;
    }
    interactivePages.delete(platform);
  }
  return closed;
}
async function logout(platform) {
  const domains = platform === 'linkedin' ? ['linkedin.com'] : platform === 'reddit' ? ['reddit.com'] : ['x.com', 'twitter.com'];
  const ctx = await browser();
  const cookies = await ctx.cookies();
  const matching = cookies.filter((cookie) => {
    const cookieDomain = String(cookie.domain || '').replace(/^\./, '').toLowerCase();
    return domains.some((domain) => cookieDomain === domain || cookieDomain.endsWith(`.${domain}`));
  });
  const page = ctx.pages()[0] || await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  try {
    for (const cookie of matching) {
      await cdp.send('Network.deleteCookies', {
        name: cookie.name,
        domain: cookie.domain,
        path: cookie.path || '/',
      });
    }
    for (const domain of domains) {
      for (const origin of [`https://${domain}`, `https://www.${domain}`]) {
        await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'local_storage' }).catch(() => {});
      }
    }
  } finally {
    await cdp.detach().catch(() => {});
  }
  const connections = await connectionStatus();
  return { ok: true, platform, connected: connections[platform] };
}
async function saveSession() {
  if (!context || !ownsBrowser || !chrome || !chrome.isConnected()) return;
  await context.storageState({ path: statePath });
  fs.chmodSync(statePath, 0o600);
}
// Found against kept, and why posts were left out, per discovery run: the
// caller registers a tally for its product object (discovery runs on
// different platforms can overlap); each post is counted once.
const eligibilityTallies = new WeakMap();
function trackEligibility(product) {
  const tally = { found: 0, kept: 0, reasons: {}, seen: new Set() };
  eligibilityTallies.set(product, tally);
  return () => ({ found: tally.found, kept: tally.kept, reasons: tally.reasons });
}
function judge(post, product) {
  const result = strictRelevance(`${post.title} ${post.body || post.excerpt || ''}`, product);
  const tally = eligibilityTallies.get(product);
  const key = post.url || `${post.title} ${post.body || post.excerpt || ''}`;
  if (tally && !tally.seen.has(key)) {
    tally.seen.add(key);
    tally.found += 1;
    if (result.eligible) tally.kept += 1;
    else tally.reasons[result.reason] = (tally.reasons[result.reason] || 0) + 1;
  }
  return result;
}
function strict(post, product) {
  return judge(post, product).eligible;
}
function filterRedditEligibility(posts, product, query) {
  const rejectionReasons = new Map();
  const eligible = [];
  for (const post of posts) {
    const result = judge(post, product);
    if (result.eligible) eligible.push({ ...post, query, priorityMatches: result.priorityMatches || [] });
    else rejectionReasons.set(result.reason, (rejectionReasons.get(result.reason) || 0) + 1);
  }
  const rejected = [...rejectionReasons.entries()].map(([reason, count]) => `${count} ${reason}`).join('; ') || 'none';
  console.log(`[reddit discovery] eligibility for "${query}": ${eligible.length} eligible, ${posts.length - eligible.length} rejected (${rejected})`);
  return eligible;
}
function linkedInProfile(text) {
  const lines = String(text || '').split(/\n+/).map((line) => line.trim()).filter(Boolean);
  const start = lines.findIndex((line) => line === 'Feed post');
  if (start < 0) return { author: '', profileHeadline: '' };
  // LinkedIn's card header is: Feed post → name → degree (optional) →
  // headline. The degree can either be appended to the name or its own line.
  const author = (lines[start + 1] || '').replace(/\s*•\s*(?:1st|2nd|3rd\+?)\s*$/i, '').trim();
  let index = start + 2;
  if (/^•?\s*(?:1st|2nd|3rd\+?)$/i.test(lines[index] || '')) index += 1;
  const candidate = lines[index] || '';
  const profileHeadline = /^(?:\d+\s*[smhdwy]|follow|like|comment|repost|send)$/i.test(candidate) ? '' : candidate;
  return { author, profileHeadline };
}
// Runs in the page on one search card: "13 reactions", "4 comments",
// "1 repost" from the labels of its count buttons and links.
function linkedInCountLabels(card) {
  const out = [];
  for (const el of card.querySelectorAll('[aria-label], [title]')) {
    const label = `${el.getAttribute('aria-label') || el.getAttribute('title') || ''}`.replace(/\s+/g, ' ').trim();
    const m = /^(\d[\d,.]*\s*[KkMm]?)\s+(reactions?|likes?|comments?|reposts?)\b/i.exec(label);
    if (m && !out.some((l) => l.endsWith(` ${m[2].toLowerCase()}`))) out.push(`${m[1]} ${m[2].toLowerCase()}`);
  }
  return out;
}
function linkedInUrl(url) {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    // LinkedIn's Copy Link action can return either a canonical post URL or
    // an arbitrary lnkd.in short-link token (not only the old /p/ format).
    return (host === 'lnkd.in' && parsed.pathname.length > 1)
      || (/(^|\.)linkedin\.com$/.test(host) && /^(?:\/feed\/update\/|\/posts\/)/.test(parsed.pathname));
  } catch { return false; }
}
function linkedInSearchUrl(url) {
  try {
    const parsed = new URL(url);
    return /(^|\.)linkedin\.com$/i.test(parsed.hostname) && parsed.pathname === '/search/results/content/';
  } catch { return false; }
}

function buildLinkedInSearchUrl(query, options = {}) {
  const params = new URLSearchParams({ keywords: query });
  if (options.datePosted) params.set('datePosted', JSON.stringify(options.datePosted));
  return `https://www.linkedin.com/search/results/content/?${params.toString()}`;
}
function buildRedditSearchUrl(query, options = {}) {
  const params = new URLSearchParams({
    q: query,
    type: 'link',
    sort: options.sort || 'relevance',
    t: options.time || 'day',
    limit: String(Math.max(1, Number(options.limit) || 50)),
  });
  const subreddit = String(options.subreddit || '').replace(/^r\//i, '').trim();
  return subreddit
    ? `https://www.reddit.com/r/${encodeURIComponent(subreddit)}/search/?${params.toString()}`
    : `https://www.reddit.com/search/?${params.toString()}`;
}
// Reddit's classic search page (old.reddit.com) lists each result with the
// post's own text, author, exact time, score and comment count. Since
// mid-November 2026 Reddit refuses the .json listing (HTTP 403, T18), and the
// new search page shows only a short snippet, so this page is read instead:
// still one page load per search phrase.
function buildRedditClassicSearchUrl(query, options = {}) {
  const params = new URLSearchParams({
    q: query,
    type: 'link',
    sort: options.sort || 'relevance',
    t: options.time || 'day',
    limit: String(Math.min(100, Math.max(1, Number(options.limit) || 50))),
  });
  const subreddit = String(options.subreddit || '').replace(/^r\//i, '').trim();
  if (subreddit) params.set('restrict_sr', 'on');
  return subreddit
    ? `https://old.reddit.com/r/${encodeURIComponent(subreddit)}/search?${params.toString()}`
    : `https://old.reddit.com/search?${params.toString()}`;
}
// Runs inside the classic search page: one item per post result. The post's
// text sits in the result's expando (collapsed by CSS, so it is read from the
// markup, not from what is visible). Link posts have no text of their own.
function readRedditSearchPage() {
  const blockText = (md) => {
    const blocks = [...md.querySelectorAll('p, li, pre, blockquote, h1, h2, h3, h4, h5, h6')]
      .filter((el) => !el.querySelector('p, li, pre, blockquote'));
    // A list item's text, or its first paragraph, starts with a bullet.
    const bullet = (el) => el.tagName === 'LI' || (el.parentElement && el.parentElement.tagName === 'LI' && el.parentElement.firstElementChild === el);
    const parts = blocks.length ? blocks.map((el) => `${bullet(el) ? '• ' : ''}${el.textContent.trim()}`) : [md.textContent.trim()];
    return parts.filter(Boolean).join('\n\n');
  };
  const num = (el) => { const m = /-?[\d,]+/.exec(el ? el.textContent : ''); return m ? Number(m[0].replace(/,/g, '')) : null; };
  const results = [...document.querySelectorAll('.search-result')];
  const items = results.map((r) => {
    const a = r.querySelector('a.search-title');
    if (!a) return null;
    const md = r.querySelector('.search-result-body .md, .search-expando .md');
    const time = r.querySelector('.search-time time[datetime], time[datetime]');
    const author = r.querySelector('.search-author .author, a.author');
    const sub = r.querySelector('a.search-subreddit-link');
    const body = md ? blockText(md) : '';
    return {
      url: a.href, title: a.textContent.trim(), body, fullText: !!body,
      author: author ? author.textContent.trim() : '',
      subreddit: sub ? sub.textContent.trim().replace(/^\/?r\//i, '') : '',
      postedAt: time ? time.getAttribute('datetime') || '' : '',
      counts: { likes: num(r.querySelector('.search-score')), replies: num(r.querySelector('.search-comments')) },
    };
  }).filter((p) => p && p.title && /\/comments\//.test(p.url));
  return { items, results: results.length, title: document.title, url: location.href };
}

async function openLinkedInSearch(page, query, options = {}) {
  const url = buildLinkedInSearchUrl(query, options);
  const timeouts = [45000, 60000];
  for (let attempt = 0; attempt < timeouts.length; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'commit', timeout: timeouts[attempt] });
      return url;
    } catch (error) {
      const timedOut = /Timeout \d+ms exceeded/i.test(error.message || '');
      // LinkedIn sometimes reaches the search document without resolving the
      // navigation lifecycle Playwright is waiting on. That page is usable.
      if (timedOut && linkedInSearchUrl(page.url())) return url;
      if (!timedOut || attempt === timeouts.length - 1) throw error;

      // A new LinkedIn tab can also stall before its first document commit.
      // Stop that pending request and make one bounded retry on the same tab.
      await page.evaluate(() => window.stop()).catch(() => {});
      await page.waitForTimeout(1000).catch(() => {});
    }
  }
  return url;
}

async function waitForLinkedInCard(card) {
  await card.waitFor({ state: 'visible', timeout: 90000 });
  const menuButton = card.locator('button[aria-label^="Open control menu"]').first();
  // A result card is not ready until its own menu button is visible. Do not
  // treat a slow card as a missing card and advance to the next result.
  await menuButton.waitFor({ state: 'visible', timeout: 90000 });
  // In LinkedIn's current search layout the visible button is inert while its
  // dynamic icon is loading. Clicking it at that point leaves
  // aria-expanded="false" and opens no menu.
  await menuButton.locator('[data-dynamic-icon-loading]').waitFor({ state: 'hidden', timeout: 90000 });
  return menuButton;
}

async function visibleCopyLink(page) {
  const copies = page.getByText(/^(?:copy link(?: to post)?|copy link to update)$/i);
  for (let attempt = 0; attempt < 360; attempt += 1) {
    const count = await copies.count();
    for (let i = count - 1; i >= 0; i -= 1) {
      const copy = copies.nth(i);
      if (await copy.isVisible()) return copy;
    }
    await page.waitForTimeout(250);
  }
  throw new Error('LinkedIn opened a post menu without a visible Copy link to post action.');
}

async function linkedInPostUrlFromCard(page, text) {
  const card = page.locator(LINKEDIN_POST_CARD).filter({ hasText: linkedInTextPattern(text) }).first();
  if (!await card.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false)) return '';
  const direct = await card.locator('a[href*="/feed/update/"], a[href*="/posts/"]').first().getAttribute('href').catch(() => '');
  if (direct) {
    try { const url = new URL(direct, 'https://www.linkedin.com').toString(); if (linkedInUrl(url)) return url; } catch (e) {}
  }
  const menu = card.locator('button[aria-label^="Open control menu"]:visible, button[aria-label*="More actions"]:visible').first();
  if (!await menu.isVisible().catch(() => false)) return '';
  await menu.click({ timeout: 15000 });
  return copyLinkedInPostUrl(page, await visibleCopyLink(page));
}

// LinkedIn's content search is server-driven UI: the page and each "load
// more" response carry every result card's data. A card's Send action holds
// `postSlugUrl` (the same permalink "Copy link to post" gives) shortly after
// that card's own key, `FEED_SOCIAL_ACTIONS_DISABLED<componentkey>`. Pair each
// permalink with the nearest key before it; a key or permalink that pairs
// more than once is dropped, so those cards fall back to Copy link. Group
// posts carry a feed/update/urn:li:groupPost:... link instead of /posts/.
const LINKEDIN_CARD_KEY_MARKER = /FEED_SOCIAL_ACTIONS_DISABLED([A-Za-z0-9_-]{20,100})/g;
const LINKEDIN_SLUG_URL = /"postSlugUrl":"(https:\/\/www\.linkedin\.com\/(?:posts|feed\/update)\/[^"\\\s]+)"/g;
const LINKEDIN_PAIR_DISTANCE = 8000;
function linkedInPermalinksFromPayload(text) {
  const body = String(text || '').replace(/\\"/g, '"');
  const events = [];
  for (const m of body.matchAll(LINKEDIN_CARD_KEY_MARKER)) events.push({ at: m.index, key: m[1] });
  for (const m of body.matchAll(LINKEDIN_SLUG_URL)) events.push({ at: m.index, url: m[1] });
  events.sort((a, b) => a.at - b.at);
  const byKey = new Map();
  const keysByUrl = new Map();
  let last = null;
  for (const event of events) {
    if (event.key) { last = event; continue; }
    if (!last || event.at - last.at > LINKEDIN_PAIR_DISTANCE || !linkedInUrl(event.url)) continue;
    const urls = byKey.get(last.key) || new Set();
    urls.add(event.url); byKey.set(last.key, urls);
    const keys = keysByUrl.get(event.url) || new Set();
    keys.add(last.key); keysByUrl.set(event.url, keys);
    last = null; // one permalink per key marker
  }
  const result = new Map();
  for (const [key, urls] of byKey) {
    const [url] = urls;
    if (urls.size === 1 && keysByUrl.get(url).size === 1) result.set(key, url);
  }
  return result;
}

// Collects permalinks from the search page and its "load more" responses
// while the page is open. lookup(keys) waits for responses still being read.
//
// LinkedIn streams these responses (1.5-3 MB each) and the page sometimes
// cancels a stream once it has drawn the cards. Chromium keeps no body for a
// canceled request, so reading it afterwards (Playwright's response.text(),
// Network.getResponseBody) failed now and then and sent its cards to Copy
// link. The data is therefore collected while it arrives
// (Network.streamResourceContent, in a CDP session of our own).
const LINKEDIN_SEARCH_DATA_BUFFER = { maxTotalBufferSize: 256 * 1024 * 1024, maxResourceBufferSize: 64 * 1024 * 1024 };
const LINKEDIN_LOOKUP_WAIT = 15000;
function linkedInSearchData(url) {
  return linkedInSearchUrl(url) || /\/flagship-web\/rsc-action\/actions\/pagination\?[^#]*contentSearchResults/.test(url);
}
async function captureLinkedInPermalinks(page) {
  const found = new Map();
  const conflicts = new Set();
  const pending = new Set();
  const read = (body) => {
    const reading = body.then((text) => {
      for (const [key, permalink] of linkedInPermalinksFromPayload(text)) {
        if (found.has(key) && found.get(key) !== permalink) conflicts.add(key);
        found.set(key, permalink);
      }
    }).catch((error) => {
      console.log(`[linkedin discovery] could not read search data (${String(error && error.message).split('\n')[0].slice(0, 120)}); its cards use Copy link`);
    }).finally(() => pending.delete(reading));
    pending.add(reading);
  };
  let stopReading;
  try {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Network.enable', LINKEDIN_SEARCH_DATA_BUFFER);
    // requestId -> { chunks, streaming, done(), fail(error) }
    const loading = new Map();
    const text = (chunks) => Buffer.concat(chunks).toString('utf8');
    cdp.on('Network.responseReceived', ({ requestId, response }) => {
      if (!linkedInSearchData(response.url)) return;
      const entry = { chunks: [], streaming: false };
      loading.set(requestId, entry);
      read(new Promise((resolve, reject) => {
        // Whatever arrived counts, also when the page canceled the stream.
        entry.done = () => resolve(entry.streaming
          ? text(entry.chunks)
          : cdp.send('Network.getResponseBody', { requestId }).then((r) => (r.base64Encoded ? Buffer.from(r.body, 'base64').toString('utf8') : r.body)));
        entry.fail = (error) => (entry.streaming && entry.chunks.length ? resolve(text(entry.chunks)) : reject(error));
        cdp.send('Network.streamResourceContent', { requestId }).then((r) => {
          entry.streaming = true;
          if (r.bufferedData) entry.chunks.unshift(Buffer.from(r.bufferedData, 'base64'));
        }).catch(() => {}); // finished already: read the stored body instead
      }));
    });
    cdp.on('Network.dataReceived', ({ requestId, data }) => {
      const entry = loading.get(requestId);
      if (entry && data) entry.chunks.push(Buffer.from(data, 'base64'));
    });
    const finish = (requestId, error) => {
      const entry = loading.get(requestId);
      if (!entry) return;
      loading.delete(requestId);
      if (error) entry.fail(error); else entry.done();
    };
    cdp.on('Network.loadingFinished', ({ requestId }) => finish(requestId));
    cdp.on('Network.loadingFailed', ({ requestId, errorText, canceled }) => finish(requestId, new Error(canceled ? 'request canceled' : errorText || 'request failed')));
    stopReading = () => {
      for (const requestId of [...loading.keys()]) finish(requestId, new Error('search finished'));
      cdp.detach().catch(() => {});
    };
  } catch (error) {
    // No CDP session for this page: read the responses through Playwright.
    const onResponse = (response) => { if (linkedInSearchData(response.url())) read(response.text()); };
    page.on('response', onResponse);
    stopReading = () => page.off('response', onResponse);
  }
  // A card's componentkeys hold its key as is or wrapped
  // ("expanded<key>FeedType_...", "update-card-focus<key>FeedType_...").
  const match = (keys) => {
    const urls = new Set();
    for (const [key, url] of found) {
      if (!conflicts.has(key) && keys.some((value) => value.includes(key))) urls.add(url);
    }
    return urls.size === 1 ? [...urls][0] : '';
  };
  return {
    async lookup(keys) {
      if (!keys.length) return '';
      if (!match(keys) && pending.size) {
        let timer;
        await Promise.race([Promise.allSettled([...pending]), new Promise((resolve) => { timer = setTimeout(resolve, LINKEDIN_LOOKUP_WAIT); })]);
        clearTimeout(timer);
      }
      return match(keys);
    },
    known: () => found.size,
    stop: () => stopReading(),
  };
}

// Every componentkey on a result card; the first one identifies the card.
async function linkedInCardKeys(card) {
  return card.evaluate((element) => {
    const keys = new Set();
    for (const node of [element, ...element.querySelectorAll('[componentkey]')]) {
      const value = node.getAttribute && node.getAttribute('componentkey');
      if (value) keys.add(value);
    }
    return { id: [...keys][0] || '', keys: [...keys] };
  }).catch(() => ({ id: '', keys: [] }));
}

function linkedInActivityUrn(value) {
  if (typeof value === 'string') {
    const match = value.match(/urn:li:activity:\d+/);
    return match ? match[0] : '';
  }
  if (!value || typeof value !== 'object') return '';
  for (const item of Object.values(value)) {
    const found = linkedInActivityUrn(item);
    if (found) return found;
  }
  return '';
}

async function copyLinkedInPostUrl(page, copy) {
  const stateKey = '__geLinkedInCopiedPostUrl';
  await page.evaluate((key) => {
    window[key] = [];
    const prototype = Object.getPrototypeOf(navigator.clipboard);
    const descriptors = {};
    for (const method of ['writeText', 'write']) {
      descriptors[method] = Object.getOwnPropertyDescriptor(prototype, method);
      Object.defineProperty(prototype, method, {
        configurable: true,
        value(...args) {
          if (method === 'writeText') window[key].push(String(args[0] || ''));
          // LinkedIn only needs a resolved promise to finish its Copy Link UI.
          // Avoid OS clipboard focus restrictions in a Playwright-controlled tab.
          return Promise.resolve();
        },
      });
    }
    document.addEventListener('copy', (event) => {
      const text = event.clipboardData?.getData('text/plain');
      if (text) window[key].push(text);
    }, true);
    window.__geRestoreClipboardWrite = () => {
      for (const [method, descriptor] of Object.entries(descriptors)) Object.defineProperty(prototype, method, descriptor);
    };
  }, stateKey);
  try {
    await copy.click({ timeout: 30000 });
    for (let attempt = 0; attempt < 360; attempt += 1) {
      const urls = await page.evaluate((key) => window[key] || [], stateKey);
      const url = urls.find((value) => linkedInUrl(value));
      if (url) return url;
      await page.waitForTimeout(250);
    }
    throw new Error('LinkedIn did not provide a post permalink for the selected result card.');
  } finally {
    await page.evaluate(() => window.__geRestoreClipboardWrite?.()).catch(() => {});
  }
}

async function connect(platform) {
  const ctx = await browser(); const page = await interactivePage(ctx, platform);
  const loginUrl = platform === 'linkedin' ? 'https://www.linkedin.com/login' : platform === 'reddit' ? 'https://www.reddit.com/login/' : 'https://x.com/i/flow/login';
  await page.goto(loginUrl, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.bringToFront().catch(() => {});
  const label = platform === 'linkedin' ? 'LinkedIn' : platform === 'reddit' ? 'Reddit' : 'X';
  return { message: `A Chrome window has opened. Sign in to ${label} there, then return here.` };
}

function xPostUrl(value) {
  try {
    const parsed = new URL(value);
    return /(^|\.)(?:x|twitter)\.com$/i.test(parsed.hostname) && /^\/[^/]+\/status\/\d+/.test(parsed.pathname);
  } catch { return false; }
}
// X has no date filter in its search page; its `since:` operator (a UTC date)
// limits results to posts from that day on. time: day / week / month / all.
const X_SINCE_DAYS = { day: 1, week: 7, month: 30 };
function xSince(time, now = Date.now()) {
  const days = X_SINCE_DAYS[time];
  return days ? new Date(now - days * 86_400_000).toISOString().slice(0, 10) : '';
}
function buildXSearchUrl(query, options = {}) {
  // X uses `f=live` for its Latest tab. Its Top tab is the default search
  // view, so deliberately omit that parameter rather than inventing one.
  const since = xSince(options.time, options.now);
  const params = new URLSearchParams({ q: since ? `${query} since:${since}` : query, src: 'typed_query' });
  if ((options.order || 'latest') === 'latest') params.set('f', 'live');
  return `https://x.com/search?${params.toString()}`;
}
const X_SHOW_MORE_SELECTOR = [
  'button[data-testid="tweet-text-show-more-link"]',
  'a[data-testid="tweet-text-show-more-link"]',
  '[data-testid="tweetText"] button:has-text("Show more")',
  '[data-testid="tweetText"] [role="link"]:has-text("Show more")',
].join(', ');
const X_TWEET_TEXT_SELECTOR = '[data-testid="tweetText"]';
const X_EXPANSION_POLL_ATTEMPTS = 20;
const X_EXPANSION_POLL_INTERVAL_MS = 100;

// X initially renders only an excerpt for some long posts in search results.
// Expand the control inside each individual article before reading tweetText so
// the stored body is the original post, not the feed preview.
async function expandXPostText(article, wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))) {
  const textNode = article.locator(X_TWEET_TEXT_SELECTOR).first();
  const preview = await textNode.innerText().catch(() => '');
  const expander = article.locator(X_SHOW_MORE_SELECTOR).first();
  if (!await expander.count().catch(() => 0)) return preview;

  const clicked = await expander.click({ timeout: 4000 }).then(() => true).catch(() => false);
  if (!clicked) return preview;

  let current = preview;
  for (let attempt = 0; attempt < X_EXPANSION_POLL_ATTEMPTS; attempt += 1) {
    current = await textNode.innerText().catch(() => current);
    // A Note Tweet expansion replaces or updates tweetText asynchronously.
    // Do not let extraction race the click and persist the original preview.
    if (current && current !== preview && current.length >= preview.length) return current;
    await wait(X_EXPANSION_POLL_INTERVAL_MS);
  }
  return current;
}
async function xDetailPostText(page, url) {
  const statusPath = new URL(url).pathname;
  await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
  const statusLink = page.locator(`a[href^="${statusPath}"] time`);
  const article = page.locator('article[data-testid="tweet"]').filter({ has: statusLink }).first();
  await article.waitFor({ state: 'visible', timeout: 20000 });
  await expandXPostText(article);
  return article.locator(X_TWEET_TEXT_SELECTOR).first().innerText().catch(() => '');
}
function collectXNoteTweetTexts(value, texts = new Map(), seen = new Set()) {
  if (!value || typeof value !== 'object' || seen.has(value)) return texts;
  seen.add(value);
  const id = String(value.rest_id || value.legacy?.id_str || '');
  const noteText = value.note_tweet?.note_tweet_results?.result?.text;
  if (/^\d+$/.test(id) && typeof noteText === 'string' && noteText.trim()) {
    texts.set(id, noteText.trim());
  }
  for (const child of Object.values(value)) collectXNoteTweetTexts(child, texts, seen);
  return texts;
}
function captureXSearchTexts(page) {
  const texts = new Map();
  const pending = new Set();
  const onResponse = (response) => {
    if (!response.url().includes('/graphql/') || !response.url().includes('/SearchTimeline')) return;
    const task = response.json()
      .then((payload) => collectXNoteTweetTexts(payload, texts))
      .catch(() => {})
      .finally(() => pending.delete(task));
    pending.add(task);
  };
  page.on('response', onResponse);
  return {
    texts,
    settle: async () => { await Promise.all([...pending]); },
    stop: () => page.off('response', onResponse),
  };
}
function xStatusId(url) {
  try { return new URL(url).pathname.match(/\/status\/(\d+)/)?.[1] || ''; }
  catch (e) { return ''; }
}
async function hydrateXPostBodies(posts, fullTextForUrl, capturedTexts = new Map()) {
  const hydrated = [];
  for (const post of posts) {
    const { needsExpansion, ...cleanPost } = post;
    const capturedBody = capturedTexts.get(xStatusId(post.url)) || '';
    if (capturedBody.length > String(post.body || '').length) {
      hydrated.push({ ...cleanPost, body: capturedBody.trim() });
      continue;
    }
    if (!needsExpansion) {
      hydrated.push(cleanPost);
      continue;
    }
    const fullBody = await fullTextForUrl(post.url).catch(() => '');
    hydrated.push(fullBody.length > String(post.body || '').length
      ? { ...cleanPost, body: fullBody.trim() }
      : cleanPost);
  }
  return hydrated;
}
function extractXArticles(articleNodes, discoveryQuery) {
  return articleNodes.map((article) => {
    const time = article.querySelector('time');
    const statusLink = time && time.closest('a[href*="/status/"]');
    const textNode = article.querySelector('[data-testid="tweetText"]');
    const user = article.querySelector('[data-testid="User-Name"]');
    const author = user ? (user.innerText || '').split('\n').filter(Boolean)[0] || '' : '';
    if (!statusLink || !textNode) return null;
    const url = new URL(statusLink.getAttribute('href'), 'https://x.com');
    url.search = ''; url.hash = '';
    const body = (textNode.innerText || '').trim();
    // Depending on the card variant, X renders this control either inside
    // tweetText or as its sibling. Search the whole article, not just textNode.
    const needsExpansion = [...article.querySelectorAll('button, a, [role="link"]')]
      .some((node) => node.getAttribute('data-testid') === 'tweet-text-show-more-link'
        || /^show more$/i.test((node.innerText || '').trim()));
    // Growth Engine: engagement counts from the buttons' labels, e.g.
    // "1 Reply. Reply", "0 reposts. Repost", "2 Likes. Like", "245 views. View
    // post analytics". Exact numbers, real zeros included; null if missing.
    // Defined here because this function runs inside the page.
    const countFrom = (selector) => {
      const node = article.querySelector(selector);
      const m = /^\s*(\d[\d,]*(?:\.\d+)?)\s*([KkMm])?\b/.exec((node && node.getAttribute('aria-label')) || '');
      if (!m) return null;
      const n = Number(m[1].replace(/,/g, '')) * (m[2] ? (/k/i.test(m[2]) ? 1000 : 1000000) : 1);
      return Number.isFinite(n) ? Math.round(n) : null;
    };
    const counts = {
      replies: countFrom('[data-testid="reply"]'),
      reposts: countFrom('[data-testid="retweet"], [data-testid="unretweet"]'),
      likes: countFrom('[data-testid="like"], [data-testid="unlike"]'),
      views: countFrom('a[href$="/analytics"]'),
    };
    return { url: url.toString(), title: '', body, author, postedAt: time.getAttribute('datetime') || '', query: discoveryQuery, needsExpansion, counts };
  }).filter(Boolean);
}
async function collectScrollPasses(platform, extract, scrollAndWait, key = (post) => post.url, options = {}) {
  const maxPasses = Math.max(1, Number(options.maxPasses) || 4);
  const limit = Math.max(1, Number(options.limit) || Number.MAX_SAFE_INTEGER);
  const maxStagnantPasses = Math.max(1, Number(options.maxStagnantPasses) || maxPasses);
  const found = new Map();
  let stagnantPasses = 0;
  for (let pass = 0; pass < maxPasses && found.size < limit; pass += 1) {
    const posts = await extract();
    let added = 0;
    for (const post of posts) {
      const id = key(post);
      if (!id || found.has(id)) continue;
      found.set(id, post);
      added += 1;
      if (found.size >= limit) break;
    }
    stagnantPasses = added ? 0 : stagnantPasses + 1;
    console.log(`[${platform} discovery] ${pass === 0 ? 'initial pass' : `scroll pass ${pass}/${maxPasses - 1}`}: ${added} new, ${found.size} total posts`);
    if (found.size >= limit || pass === maxPasses - 1 || stagnantPasses >= maxStagnantPasses) break;
    await scrollAndWait([...found.keys()], pass + 1);
  }
  return [...found.values()].slice(0, limit);
}
// What an X search page shows when it lists no posts: X's own "No results"
// page, an error (X limiting searches), a sign-in page, or nothing at all.
async function xEmptySearchState(page) {
  try {
    if (/\/(login|i\/flow)/.test(new URL(page.url()).pathname)) return 'signed_out';
    return await page.evaluate(() => {
      const text = (document.querySelector('main') || document.body)?.innerText || '';
      if (document.querySelector('[data-testid="emptyState"]') || /No results for/i.test(text)) return 'no_results';
      if (/Something went wrong|Try reloading|rate limit/i.test(text)) return 'error';
      return 'nothing';
    });
  } catch { return 'nothing'; }
}
// options.report, when given, gets `shown` for a search with no posts.
async function xSearch(query, product, options = {}) {
  const ctx = await browser(); const page = await ctx.newPage();
  const captured = captureXSearchTexts(page);
  let detailPage;
  let detailLoads = 0;
  try {
    await page.goto(buildXSearchUrl(query, options), { waitUntil: 'commit', timeout: 45000 });
    await page.locator('article[data-testid="tweet"]').first().waitFor({ state: 'visible', timeout: 20000 }).catch(() => {});
    const extract = async () => {
      await captured.settle();
      return page.locator('article[data-testid="tweet"]').evaluateAll(extractXArticles, query);
    };
    const scrollAndWait = async (knownUrls) => {
      const articles = page.locator('article[data-testid="tweet"]');
      const count = await articles.count();
      if (count) await articles.nth(count - 1).scrollIntoViewIfNeeded().catch(() => {});
      await page.evaluate(() => window.scrollBy(0, Math.max(window.innerHeight, 900))).catch(() => {});
      await page.waitForFunction((known) => {
        const seen = new Set(known);
        return [...document.querySelectorAll('article[data-testid="tweet"] a[href*="/status/"]')]
          .some((link) => {
            try {
              const url = new URL(link.getAttribute('href'), 'https://x.com');
              url.search = ''; url.hash = '';
              return !seen.has(url.toString());
            } catch (e) { return false; }
          });
      }, knownUrls, { timeout: 10000 }).catch(() => {});
    };
    const discovered = await collectScrollPasses('x', extract, scrollAndWait, (post) => post.url, {
      limit: Math.max(1, Math.min(50, Number(options.limit) || 50)),
      maxPasses: 25,
      maxStagnantPasses: 4,
    });
    if (!discovered.length) {
      const shown = await xEmptySearchState(page);
      if (options.report) options.report.shown = shown;
      console.log(`[x discovery] "${query}": no posts (X showed: ${shown})`);
    }
    await captured.settle();
    const hydrated = await hydrateXPostBodies(discovered, async (url) => {
      detailLoads += 1;
      if (!detailPage) detailPage = await ctx.newPage();
      return xDetailPostText(detailPage, url);
    }, captured.texts);
    const capturedBodies = hydrated.filter((post) => {
      const capturedBody = captured.texts.get(xStatusId(post.url)) || '';
      return capturedBody && post.body === capturedBody.trim();
    }).length;
    console.log(`[x discovery] full text: ${capturedBodies} from SearchTimeline, ${detailLoads} detail-page fallback${detailLoads === 1 ? '' : 's'}`);
    return hydrated.filter((post) => xPostUrl(post.url) && strict(post, product));
  } finally {
    captured.stop();
    await captured.settle();
    await saveSession().catch(() => {});
    await detailPage?.close().catch(() => {});
    await page.close().catch(() => {});
  }
}
async function redditSearch(query, product, options = {}) {
  const ctx = await browser(); const page = await ctx.newPage();
  try {
    const classicUrl = buildRedditClassicSearchUrl(query, options);
    try {
      await page.goto(classicUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      const read = await page.evaluate(readRedditSearchPage);
      const posts = read.items.slice(0, Math.max(1, Number(options.limit) || 50));
      console.log(`[reddit discovery] classic search page for "${query}": ${posts.length} posts, ${posts.filter((p) => p.fullText).length} with their own text (${read.results} results; ${read.title})`);
      if (posts.length || read.results === 0 && /search results/i.test(read.title)) return filterRedditEligibility(posts, product, query);
    } catch (error) {
      console.warn(`[reddit discovery] classic search page unavailable; using the new page's snippets: ${error.message}`);
    }
    await page.goto(buildRedditSearchUrl(query, options), { waitUntil: 'commit', timeout: 45000 });
    await page.locator('a[href*="/comments/"]').first().waitFor({ state: 'attached', timeout: 12000 }).catch(() => {});
    const found = new Map();
    const postLimit = Math.max(1, Number(options.limit) || 50);
    const maxScrollPasses = 10;
    let stagnantPasses = 0;
    for (let pass = 0; pass < maxScrollPasses; pass += 1) {
      const beforeSize = found.size;
      const posts = await page.locator('search-telemetry-tracker[click-events="search/click/post"]').evaluateAll((trackers) => trackers.map((t) => {
        try {
          const ctxStr = t.getAttribute('data-faceplate-tracking-context');
          if (!ctxStr) return null;
          const ctx = JSON.parse(ctxStr);
          const a = t.querySelector('a[data-testid="post-title"]');
          if (!ctx.post || !a) return null;
          return {
            url: a.href,
            title: ctx.post.title || '',
            // Only Reddit's snippet: the card's own text is the subreddit, age and title again.
            body: (ctx.search && ctx.search.snippet) || '',
            author: (ctx.profile && ctx.profile.name) || '',
            subreddit: (ctx.subreddit && ctx.subreddit.name) || ''
          };
        } catch (e) { return null; }
      }).filter((p) => p && p.title && p.url));
      for (const post of posts) {
        if (found.size >= postLimit) break;
        found.set(post.url, post);
      }
      const newCount = found.size - beforeSize;
      console.log(`[reddit discovery] scroll pass ${pass + 1}/${maxScrollPasses}: ${newCount} new, ${found.size} total posts`);
      if (found.size >= postLimit) break;
      stagnantPasses = newCount ? 0 : stagnantPasses + 1;
      if (stagnantPasses >= 2) break;
      const trackersList = page.locator('search-telemetry-tracker[click-events="search/click/post"]');
      const beforeCount = await trackersList.count();
      if (beforeCount > 0) {
        await trackersList.nth(beforeCount - 1).scrollIntoViewIfNeeded().catch(() => {});
        // Fallback explicit scroll in case the container requires it
        await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight)).catch(() => {});
      }
      await page.waitForFunction((old) => document.querySelectorAll('search-telemetry-tracker[click-events="search/click/post"]').length > old, beforeCount, { timeout: 3500 }).catch(() => {});
    }
    return filterRedditEligibility([...found.values()].slice(0, postLimit), product, query);
  } finally { await saveSession().catch(() => {}); await page.close().catch(() => {}); }
}
async function linkedInSearchOnPage(page, query, product, options = {}) {
  const started = Date.now();
  const permalinks = await captureLinkedInPermalinks(page);
  try {
    await openLinkedInSearch(page, query, options);
    try {
      await page.waitForSelector('div[role="listitem"]', { state: 'visible', timeout: 45000 });
    } catch (err) {
      if (/Timeout/i.test(err.message)) {
        const shown = await page.evaluate(() => `${document.title} | ${location.pathname} | ${(document.body.innerText || '').replace(/\s+/g, ' ').slice(0, 160)}`).catch(() => '');
        console.log(`[linkedin discovery] no results within 45s for "${query}": ${shown}`);
        return [];
      }
      throw err;
    }
    let inspected = 0;
    const stats = { pageData: 0, copyLink: 0 };
    // Cards stay in the list while scrolling; each is read once.
    const done = new Set();
    const extract = async () => {
      const posts = [];
      const cards = page.locator('div[role="listitem"]'); const count = await cards.count();
      for (let i = 0; i < count; i += 1) {
        const card = cards.nth(i);
        await card.waitFor({ state: 'visible', timeout: 90000 });
        const { id: cardId, keys } = await linkedInCardKeys(card);
        if (cardId && done.has(cardId)) continue;
        const seeMores = card.locator('button.see-more-less-update-text-indicator, button:has-text("see more"), button:has-text("See more"), button:has-text("…see more")');
        const countSeeMores = await seeMores.count();
        for (let j = 0; j < countSeeMores; j += 1) {
          await seeMores.nth(j).click({timeout: 2000}).catch(() => {});
        }
        // Read the card once LinkedIn has redrawn it with the full text.
        for (let wait = 0; countSeeMores && wait < 6; wait += 1) {
          await page.waitForTimeout(250);
          if (!await seeMores.count().catch(() => 0)) break;
        }
        const cardText = await card.innerText();
        const text = cardText.replace(/\s+/g, ' ').trim();
        const profile = linkedInProfile(cardText);
        // The footer shows its counts as bare numbers beside icons; their
        // labels ("13 reactions", "4 comments") say which is which.
        const countLabels = await card.evaluate(linkedInCountLabels).catch(() => []);
        const body = [cardText.trim(), ...countLabels].join('\n');
        const post = { title: text.split('\n')[0] || text, body, fingerprint: text.slice(0, 240), query, ...profile };
        if (!post.title.startsWith('Feed post')) { if (cardId) done.add(cardId); continue; }
        inspected += 1;
        let url = await permalinks.lookup(keys);
        if (url) stats.pageData += 1;
        else {
          // Not in the page data (or not unambiguously): open this card's menu.
          console.log(`[linkedin discovery] Copy link for "${(profile.author || text.slice(10, 50)).slice(0, 60)}": no page-data link for card ${cardId || '(no key)'} (${keys.length} keys, ${permalinks.known()} links known)`);
          const menuButton = await waitForLinkedInCard(card);
          await menuButton.click({ timeout: 30000 });
          const copy = await visibleCopyLink(page);
          url = await copyLinkedInPostUrl(page, copy);
          await page.keyboard.press('Escape').catch(() => {});
          stats.copyLink += 1;
        }
        if (cardId) done.add(cardId);
        posts.push({ ...post, url });
      }
      return posts;
    };
    const scrollAndWait = async (knownUrls) => {
      const knownFingerprints = await page.locator('div[role="listitem"]').evaluateAll((cards) => cards.map((card) =>
        (card.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 240)
      ).filter(Boolean));
      const currentCount = await page.locator('div[role="listitem"]').count();
      if (currentCount > 0) {
        await page.locator('div[role="listitem"]').nth(currentCount - 1).scrollIntoViewIfNeeded().catch(() => {});
      }
      await page.evaluate(() => window.scrollBy(0, Math.max(window.innerHeight, 900))).catch(() => {});
      await page.waitForFunction((known) => {
        const seen = new Set(known);
        return [...document.querySelectorAll('div[role="listitem"]')].some((card) => {
          const fingerprint = (card.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 240);
          return fingerprint && !seen.has(fingerprint);
        });
      }, knownFingerprints, { timeout: 10000 }).catch(() => {});
    };
    // LinkedIn adds three results per scroll. Opening every card's menu used
    // to take long enough for two or three pages to load during each of the
    // default four passes (about 24 results); without those clicks, eight
    // passes keep that coverage. Stop early when two scrolls add nothing.
    const discovered = await collectScrollPasses('linkedin', extract, scrollAndWait, undefined, { maxPasses: 8, maxStagnantPasses: 2 });
    // This mirrors the POC: after direct card inspection has started, never
    // replace a post URL with a search-engine result. Only use permalinks from
    // LinkedIn itself. The DOM fallback is solely for LinkedIn layouts that
    // expose direct post links but no result cards at all.
    // The Copy Link handler belongs to the exact card whose menu was opened;
    // do not navigate away from the search results just to verify it again.
    console.log(`[linkedin discovery] ${inspected} posts in ${Math.round((Date.now() - started) / 100) / 10}s: ${stats.pageData} links from page data, ${stats.copyLink} by Copy link`);
    if (discovered.length) return discovered.filter((post) => linkedInUrl(post.url) && strict(post, product));
    if (inspected) return [];
    const fallback = await page.locator('a[href*="/feed/update/"], a[href*="/posts/"]').evaluateAll((links, discoveryQuery) => {
      const unique = new Set();
      return links.map((link) => {
        const textContent = (link.closest('article, li, div')?.innerText || link.innerText || '').trim();
        const text = textContent.replace(/\s+/g, ' ').trim();
        return { url: link.href.split('?')[0], title: text.split('\n')[0] || text, body: textContent, query: discoveryQuery };
      }).filter((post) => post.url && !unique.has(post.url) && unique.add(post.url));
    }, query);
    return fallback.filter((post) => linkedInUrl(post.url) && strict(post, product));
  } finally {
    permalinks.stop();
  }
}

async function runLinkedInQueries(queries, searchOne) {
  const found = new Map();
  const errors = [];
  let completed = 0;
  for (let index = 0; index < queries.length; index += 1) {
    const query = queries[index];
    console.log(`[linkedin discovery] query ${index + 1}/${queries.length}: ${query}`);
    try {
      const posts = await searchOne(query);
      completed += 1;
      posts.forEach((post) => found.set(post.url, post));
    } catch (error) {
      errors.push(error);
      console.error(`[linkedin discovery] query failed: ${query}: ${error.message}`);
    }
  }
  if (!completed && errors.length) throw errors[0];
  return [...found.values()];
}

async function linkedInSearchMany(queries, product, options = {}) {
  const list = Array.isArray(queries) ? queries.filter(Boolean) : [];
  if (!list.length) return [];
  const ctx = await browser(); const page = await ctx.newPage();
  try {
    await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'https://www.linkedin.com' });
    return await runLinkedInQueries(list, (query) => linkedInSearchOnPage(page, query, product, options));
  } finally {
    await saveSession().catch(() => {});
    await page.close().catch(() => {});
  }
}

async function linkedInSearch(query, product, options = {}) {
  return linkedInSearchMany([query], product, options);
}
function commentLengthLimit(platform) {
  // X decides the real limit from the signed-in account. Premium accounts can
  // submit longer replies, so a fixed local 280-character rejection is wrong.
  return platform === 'linkedin' ? 3000 : platform === 'reddit' ? 10000 : null;
}
async function xReplyEditor(page) {
  const selector = '[data-testid="tweetTextarea_0"][contenteditable="true"]:visible';
  // Opening Reply can leave the permalink's inline composer visible behind
  // X's modal. The global first match then points at that covered editor and
  // its backdrop intercepts every pointer click. Prefer the editor rendered
  // in X's top-level layer, falling back to the last inline editor only for
  // layouts that do not open a dialog/sheet.
  const layered = page.locator(`#layers ${selector}`).last();
  await layered.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
  if (await layered.isVisible().catch(() => false)) return layered;

  const inline = page.locator(selector).last();
  await inline.waitFor({ state: 'visible', timeout: 10000 });
  return inline;
}
async function submitXReply(page, editor, commentText) {
  // X uses Draft.js and can immediately discard Playwright's generic fill()
  // update. Keyboard insertion goes through the same input events as a person.
  // Programmatic focus is intentional: X sometimes keeps a transparent modal
  // mask above the composer while animating it, which makes pointer clicks
  // time out even though the editor is visible and enabled.
  await editor.focus();
  await page.keyboard.insertText(commentText);
  let entered = '';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    entered = String(await editor.textContent().catch(() => '')).replace(/\u200B/g, '').trim();
    if (entered === commentText.trim()) break;
    await page.waitForTimeout(250);
  }
  if (entered !== commentText.trim()) {
    throw new Error('X did not retain the reply text in its composer. Nothing was submitted.');
  }
  // X alternates between dialog, sheet, and inline reply layouts. Bind the
  // button structurally to this exact editor instead of relying on a wrapper
  // name that changes between layouts.
  const composer = editor.locator('xpath=ancestor::*[.//*[@data-testid="tweetButton" or @data-testid="tweetButtonInline"]][1]');
  if (!await composer.count()) throw new Error('X opened a reply editor without a matching submit button. Nothing was submitted.');
  const submit = composer.locator('[data-testid="tweetButton"], [data-testid="tweetButtonInline"]').last();
  await submit.waitFor({ state: 'visible', timeout: 15000 });
  for (let attempt = 0; attempt < 20 && await submit.isDisabled().catch(() => false); attempt += 1) {
    await page.waitForTimeout(250);
  }
  if (await submit.isDisabled().catch(() => false)) {
    throw new Error('X did not accept this reply. Shorten it to the character limit shown in the X composer.');
  }
  await submit.click({ timeout: 15000 });
}

function xPostComposerEditor(page) {
  const selector = '[data-testid="tweetTextarea_0"][contenteditable="true"]:visible';
  // /compose/post normally lives in X's top-level layers. Keep the same
  // preference as replies because X can retain a hidden home composer behind
  // the compose sheet.
  return page.locator(`#layers ${selector}`).last();
}

async function submitXPost(page, editor, postText) {
  await editor.focus();
  await page.keyboard.insertText(postText);
  let entered = '';
  for (let attempt = 0; attempt < 20; attempt += 1) {
    entered = String(await editor.textContent().catch(() => '')).replace(/\u200B/g, '').trim();
    if (entered === postText.trim()) break;
    await page.waitForTimeout(250);
  }
  if (entered !== postText.trim()) throw new Error('X did not retain the post text in its composer. Nothing was submitted.');
  const composer = editor.locator('xpath=ancestor::*[.//*[@data-testid="tweetButton" or @data-testid="tweetButtonInline"]][1]');
  if (!await composer.count()) throw new Error('X opened a post composer without a matching submit button. Nothing was submitted.');
  const submit = composer.locator('[data-testid="tweetButton"], [data-testid="tweetButtonInline"]').last();
  await submit.waitFor({ state: 'visible', timeout: 15000 });
  for (let attempt = 0; attempt < 20 && await submit.isDisabled().catch(() => false); attempt += 1) await page.waitForTimeout(250);
  if (await submit.isDisabled().catch(() => false)) throw new Error('X did not accept this post. Shorten it to the character limit shown in the X composer.');
  await submit.click({ timeout: 15000 });
}

function normalXText(value) {
  return String(value || '').replace(/\u200B/g, '').replace(/\s+/g, ' ').trim();
}

function createdTweetFromPayload(payload, submittedText, fallbackHandle = '') {
  const matches = [];
  const seen = new Set();
  const visit = (value) => {
    if (!value || typeof value !== 'object' || seen.has(value)) return;
    seen.add(value);
    const id = String(value.rest_id || value.legacy?.id_str || '');
    const legacy = value.legacy || {};
    // CreateTweet responses vary by X client version.  In particular, the
    // author can be present in core, legacy, or omitted entirely even though
    // the newly-created tweet id is present.
    const handle = String(
      legacy.screen_name
      || value.core?.screen_name
      || value.core?.user_results?.result?.legacy?.screen_name
      || value.core?.user_results?.result?.core?.screen_name
      || ''
    );
    const text = String(legacy.full_text || legacy.text || value.note_tweet?.note_tweet_results?.result?.text || '');
    if (/^\d+$/.test(id)) matches.push({ id, handle, text });
    for (const child of Object.values(value)) visit(child);
  };
  visit(payload);
  const wanted = normalXText(submittedText);
  // Never fall back to an arbitrary numeric object in a GraphQL response:
  // those can be user ids or unrelated tweets.  A submitted-text match is the
  // minimum evidence needed before constructing a public permalink.
  const matched = matches.find((match) => normalXText(match.text) === wanted && match.handle)
    || matches.find((match) => normalXText(match.text) === wanted)
    || null;
  return matched && { ...matched, handle: matched.handle || String(fallbackHandle || '') };
}

function xHandleFromProfileHref(href) {
  try {
    const path = new URL(href, 'https://x.com').pathname;
    const handle = path.match(/^\/([^/]+)$/)?.[1] || '';
    return /^(home|explore|notifications|messages|compose|settings|i)$/i.test(handle) ? '' : handle;
  } catch { return ''; }
}

async function signedInXHandle(page) {
  const profile = page.locator('a[data-testid="AppTabBar_Profile_Link"]').first();
  const href = await profile.getAttribute('href').catch(() => '');
  const fromProfileLink = xHandleFromProfileHref(href);
  if (fromProfileLink) return fromProfileLink;
  // X's responsive navigation can omit the profile-link test id, but its
  // signed-in account switcher still renders the account's @handle.
  const accountText = await page.locator('[data-testid="SideNav_AccountSwitcher_Button"]').first().innerText().catch(() => '');
  return String(accountText).match(/@([A-Za-z0-9_]+)/)?.[1] || '';
}

function canonicalXPostUrl(handle, id) {
  return `https://x.com/${encodeURIComponent(handle)}/status/${id}`;
}

async function matchingXProfilePostUrls(page, handle, expectedText, attempts = 1) {
  if (!handle || !expectedText) return [];
  const wanted = normalXText(expectedText);
  const prefix = `/${handle}/status/`;
  await page.goto(`https://x.com/${encodeURIComponent(handle)}`, { waitUntil: 'commit', timeout: 45000 });
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const articles = page.locator('article[data-testid="tweet"]');
    const count = Math.min(await articles.count().catch(() => 0), 30);
    const urls = [];
    for (let index = 0; index < count; index += 1) {
      const article = articles.nth(index);
      const text = normalXText(await article.locator(X_TWEET_TEXT_SELECTOR).first().innerText().catch(() => ''));
      if (text !== wanted) continue;
      const href = await article.locator(`a[href^="${prefix}"]`).first().getAttribute('href').catch(() => '');
      const id = xStatusId(`https://x.com${href || ''}`);
      if (id) urls.push(canonicalXPostUrl(handle, id));
    }
    if (urls.length || attempt === attempts - 1) return [...new Set(urls)];
    await page.waitForTimeout(250);
  }
  return [];
}

function isXCreateTweetResponse(response) {
  if (!/\/graphql\//.test(response.url())) return false;
  const requestData = response.request().postData() || '';
  return /(CreateTweet|TweetCreate)/i.test(`${response.url()} ${requestData}`);
}

async function verifyXPublishedPost(url, expectedText = '') {
  if (!xPostUrl(url)) return { verified: false, reason: 'The supplied URL is not an exact X post URL.' };
  const ctx = await browser();
  const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
    const statusPath = new URL(url).pathname;
    const article = page.locator(`article[data-testid="tweet"]:has(a[href^="${statusPath}"])`).first();
    if (!await article.waitFor({ state: 'visible', timeout: 30000 }).then(() => true).catch(() => false)) {
      return { verified: false, reason: 'X could not load that post URL.' };
    }
    const text = normalXText(await article.locator(X_TWEET_TEXT_SELECTOR).first().innerText().catch(() => ''));
    if (expectedText && text !== normalXText(expectedText)) {
      return { verified: false, reason: 'The X post content does not match this publishing job.' };
    }
    return { verified: true, text };
  } finally {
    await saveSession().catch(() => {});
    await page.close().catch(() => {});
  }
}

async function xPostArticle(page, url) {
  if (!xPostUrl(url)) throw new Error('Only an exact X post URL can be changed.');
  await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
  const statusPath = new URL(url).pathname;
  const article = page.locator(`article[data-testid="tweet"]:has(a[href^="${statusPath}"])`).first();
  await article.waitFor({ state: 'visible', timeout: 30000 });
  return article;
}

async function openXPostMenu(article) {
  const more = article.locator('[data-testid="caret"]').first();
  await more.waitFor({ state: 'visible', timeout: 15000 });
  await more.click({ timeout: 15000 });
}

async function deleteXPost(url, expectedText = '') {
  const ctx = await browser();
  const page = await ctx.newPage();
  try {
    const article = await xPostArticle(page, url);
    const existing = normalXText(await article.locator(X_TWEET_TEXT_SELECTOR).first().innerText().catch(() => ''));
    if (expectedText && existing !== normalXText(expectedText)) throw new Error('The live X post no longer matches the saved post text. Refresh before deleting.');
    await openXPostMenu(article);
    // X currently labels this action simply “Delete” for an original post.
    // Older layouts used “Delete post”, so support both labels.
    const remove = page.getByText(/^Delete(?: post)?$/i).last();
    if (!await remove.isVisible().catch(() => false)) throw new Error('X did not show the delete action for this post. Nothing was deleted.');
    await remove.click({ timeout: 15000 });
    const confirm = page.locator('[data-testid="confirmationSheetConfirm"]:visible').last();
    await confirm.waitFor({ state: 'visible', timeout: 15000 });
    await confirm.click({ timeout: 15000 });
    await page.waitForTimeout(1000);
    await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
    const statusPath = new URL(url).pathname;
    const stillThere = page.locator(`article[data-testid="tweet"]:has(a[href^="${statusPath}"])`).first();
    if (await stillThere.waitFor({ state: 'visible', timeout: 15000 }).then(() => true).catch(() => false)) {
      throw new Error('X still shows this post after deletion. Its local record was left unchanged.');
    }
    return { ok: true, url };
  } finally {
    await saveSession().catch(() => {});
    await page.close().catch(() => {});
  }
}

async function publishXPost(postText) {
  if (!postText || !postText.trim()) throw new Error('Enter post text before publishing.');
  const ctx = await browser();
  const page = await ctx.newPage();
  let clicked = false;
  let responseListener;
  try {
    // The mutation response frequently has the tweet id but no screen name.
    // Read the signed-in account from X's own navigation before opening the
    // composer, and snapshot identical posts so the UI fallback cannot mistake
    // an older duplicate for the post created by this job.
    await page.goto('https://x.com/home', { waitUntil: 'commit', timeout: 45000 });
    const accountHandle = await signedInXHandle(page);
    const existingMatchingUrls = new Set(await matchingXProfilePostUrls(page, accountHandle, postText, 1).catch(() => []));

    await page.goto('https://x.com/compose/post', { waitUntil: 'commit', timeout: 45000 });
    let editor = xPostComposerEditor(page);
    await editor.waitFor({ state: 'visible', timeout: 15000 }).catch(() => {});
    if (!await editor.isVisible().catch(() => false)) {
      await page.goto('https://x.com/home', { waitUntil: 'commit', timeout: 45000 });
      editor = page.locator('[data-testid="tweetTextarea_0"][contenteditable="true"]:visible').last();
      await editor.waitFor({ state: 'visible', timeout: 15000 });
    }
    const creationBodies = [];
    responseListener = (response) => {
      if (!isXCreateTweetResponse(response)) return;
      response.json().then((body) => creationBodies.push(body)).catch(() => {});
    };
    page.on('response', responseListener);
    await submitXPost(page, editor, postText);
    clicked = true;
    let created = null;
    // Give X's mutation response a bounded opportunity to arrive.  The event
    // listener avoids a race where waitForResponse misses a fast response.
    for (let attempt = 0; attempt < 60 && !created; attempt += 1) {
      created = creationBodies.map((body) => createdTweetFromPayload(body, postText, accountHandle)).find((value) => value?.id) || null;
      if (!created) await page.waitForTimeout(250);
    }
    if ((!created || !created.id || !created.handle) && accountHandle) {
      // Last resort: X may acknowledge CreateTweet without returning usable
      // tweet data.  Only accept a matching post that was absent immediately
      // before the click, then verify its canonical permalink below.
      const urls = await matchingXProfilePostUrls(page, accountHandle, postText, 80).catch(() => []);
      const newUrl = urls.find((url) => !existingMatchingUrls.has(url));
      if (newUrl) created = { id: xStatusId(newUrl), handle: accountHandle };
    }
    if (!created || !created.id || !created.handle) {
      const error = new Error('X accepted the post, but its exact permalink could not be captured. Check X before attempting another post.');
      error.submissionPhase = 'submit_clicked';
      throw error;
    }
    const url = canonicalXPostUrl(created.handle, created.id);
    await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
    const statusPath = new URL(url).pathname;
    const article = page.locator(`article[data-testid="tweet"]:has(a[href^="${statusPath}"])`).first();
    await article.waitFor({ state: 'visible', timeout: 30000 });
    const rendered = normalXText(await article.locator(X_TWEET_TEXT_SELECTOR).first().innerText());
    if (rendered !== normalXText(postText)) {
      const error = new Error('X returned a post URL, but the published content could not be verified. Check X before attempting another post.');
      error.submissionPhase = 'verification';
      throw error;
    }
    return { ok: true, id: created.id, handle: created.handle, url, verified: true };
  } catch (error) {
    if (clicked && !error.submissionPhase) error.submissionPhase = 'submit_clicked';
    throw error;
  } finally {
    if (responseListener) page.off('response', responseListener);
    await saveSession().catch(() => {});
    await page.close().catch(() => {});
  }
}

function redditPostUrl(url) {
  try {
    const parsed = new URL(url);
    return /(^|\.)reddit\.com$/i.test(parsed.hostname) && /^\/r\/[^/]+\/comments\/[^/]+/i.test(parsed.pathname);
  } catch (e) { return false; }
}

function canonicalRedditPostUrl(url) {
  const parsed = new URL(url);
  parsed.search = ''; parsed.hash = '';
  return parsed.toString().replace(/\/$/, '');
}

async function publishRedditPost(subreddit, title, text, flair = '') {
  const community = String(subreddit || '').replace(/^r\//i, '').trim();
  const cleanTitle = String(title || '').trim();
  const cleanText = String(text || '').trim();
  if (!/^[A-Za-z0-9_]{3,21}$/.test(community)) throw new Error('Enter a valid subreddit name, without r/.');
  if (!cleanTitle) throw new Error('Enter a Reddit post title.');
  if (!cleanText) throw new Error('Enter Reddit post content.');
  const ctx = await browser(); const page = await ctx.newPage();
  let clicked = false;
  try {
    await page.goto(`https://www.reddit.com/r/${encodeURIComponent(community)}/submit/`, { waitUntil: 'commit', timeout: 45000 });
    const titleBox = page.locator('textarea[name="title"]:visible, input[name="title"]:visible').first();
    await titleBox.waitFor({ state: 'visible', timeout: 20000 });
    await titleBox.fill(cleanTitle);
    const bodyBox = page.locator('div[contenteditable="true"][role="textbox"]:visible, textarea[name="text"]:visible').last();
    await bodyBox.waitFor({ state: 'visible', timeout: 15000 });
    await bodyBox.fill(cleanText);
    const flairRequired = await page.getByText(/your post must contain post flair/i).first().isVisible().catch(() => false);
    if (flairRequired && !String(flair).trim()) {
      throw new Error('This subreddit requires post flair. Enter the exact flair name shown by Reddit, then create the post again.');
    }
    if (String(flair).trim()) {
      const addFlair = page.locator('button:has-text("Add flair"), button:has-text("Add flair and tags")').first();
      if (!await addFlair.isVisible().catch(() => false)) {
        throw new Error(`Reddit did not offer a flair picker for “${flair}”. Remove the flair or check the community rules.`);
      }
      await addFlair.click({ timeout: 15000 });
      const flairOption = page.getByText(new RegExp(`^${String(flair).trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i')).last();
      if (!await flairOption.isVisible().catch(() => false)) {
        throw new Error(`Reddit could not find the flair “${flair}” in this community.`);
      }
      await flairOption.click({ timeout: 15000 });
      const apply = page.getByRole('button', { name: /^(?:apply|save)$/i }).last();
      if (await apply.isVisible().catch(() => false)) await apply.click({ timeout: 15000 });
    }
    const submit = page.getByRole('button', { name: /^(?:post|submit)$/i }).last();
    await submit.waitFor({ state: 'visible', timeout: 15000 });
    // Reddit validates the form after typing and enables Post about half a
    // second later (measured); checking at once wrongly reported it disabled.
    for (let waited = 0; waited < 10000 && !await submit.isEnabled().catch(() => false); waited += 250) await page.waitForTimeout(250);
    if (!await submit.isEnabled().catch(() => false)) {
      throw new Error(flairRequired
        ? 'Reddit still has Post disabled. Check that the selected flair meets this community’s requirements.'
        : 'Reddit has Post disabled. Check the community rules and required fields.');
    }
    await submit.click({ timeout: 15000 });
    clicked = true;
    // Reddit normally returns to the subreddit feed with ?created=t3_<id>
    // instead of navigating straight to the permalink. Capture that server-
    // assigned id, then open the canonical post page and verify it there.
    let thingId = '';
    for (let attempt = 0; attempt < 90 && !thingId; attempt += 1) {
      const current = new URL(page.url());
      const created = current.searchParams.get('created') || '';
      if (/^t3_[A-Za-z0-9]+$/i.test(created)) thingId = created.slice(3);
      if (!thingId) await page.waitForTimeout(500);
    }
    if (!thingId) {
      const error = new Error('Reddit accepted the post, but did not return its post ID. Check Reddit before posting again.');
      error.submissionPhase = 'submit_clicked';
      throw error;
    }
    await page.goto(`https://www.reddit.com/r/${encodeURIComponent(community)}/comments/${thingId}/`, { waitUntil: 'commit', timeout: 45000 });
    const url = canonicalRedditPostUrl(page.url());
    const renderedTitle = await page.locator('h1:visible').first().innerText().catch(() => '');
    if (renderedTitle.trim() !== cleanTitle) {
      const error = new Error('Reddit opened a post URL, but the published title could not be verified. Check Reddit before posting again.');
      error.submissionPhase = 'verification';
      throw error;
    }
    return { ok: true, url, ref: thingId, verified: true };
  } catch (error) {
    if (clicked && !error.submissionPhase) error.submissionPhase = 'submit_clicked';
    throw error;
  } finally { await saveSession().catch(() => {}); await page.close().catch(() => {}); }
}

async function deleteRedditPost(url, expectedTitle = '') {
  if (!redditPostUrl(url)) throw new Error('Only an exact Reddit post URL can be deleted.');
  const ctx = await browser(); const page = await ctx.newPage();
  try {
    await page.goto(url, { waitUntil: 'commit', timeout: 45000 });
    const title = await page.locator('h1:visible').first().innerText().catch(() => '');
    if (expectedTitle && title.trim() !== String(expectedTitle).trim()) throw new Error('The live Reddit post no longer matches the saved title. Nothing was deleted.');
    // Current shreddit calls the post overflow control “Open user actions”.
    // Keep the older labels for layouts Reddit still serves intermittently.
    const more = page.locator('shreddit-post-overflow-menu button[aria-label="Open user actions"]:visible, button[aria-label*="More actions" i]:visible, button[aria-label*="More options" i]:visible').last();
    await more.waitFor({ state: 'visible', timeout: 20000 });
    await more.click({ timeout: 15000 });
    const remove = page.getByText(/^Delete(?: post)?$/i).last();
    if (!await remove.isVisible().catch(() => false)) throw new Error('Reddit did not show a delete option for this post. Nothing was deleted.');
    await remove.click({ timeout: 15000 });
    const confirm = page.locator('#deleteBtn:visible, button:has-text("Yes, Delete"):visible, button:has-text("Delete post"):visible').first();
    await confirm.waitFor({ state: 'visible', timeout: 15000 });
    await confirm.click({ timeout: 15000 });
    await page.waitForTimeout(1000);
    const deleted = await page.getByText(/post deleted|deleted by user/i).first().isVisible().catch(() => false);
    if (!deleted) throw new Error('Reddit did not confirm deletion. The local record was left unchanged.');
    return { ok: true, url: canonicalRedditPostUrl(url) };
  } finally { await saveSession().catch(() => {}); await page.close().catch(() => {}); }
}

// A LinkedIn post card. Current LinkedIn renders posts (also on a post's own
// /feed/update/ page) as div[role="listitem"] with generated class names and
// no <article> or .feed-shared-update-v2 any more; the older selectors stay
// for pages that still use them.
const LINKEDIN_POST_CARD = 'article, .feed-shared-update-v2, [role="listitem"]';
// LinkedIn renders each line of a post as its own block, so the card's text
// has no space where the author had a line break ("about AI:AI is ...").
// Compare post text ignoring whitespace.
const compactLinkedInText = (value) => normalLinkedInText(value).replace(/\s+/g, '');
const linkedInTextContains = (haystack, needle) => compactLinkedInText(haystack).includes(compactLinkedInText(needle));
// Playwright hasText pattern for the start of a post, whitespace-insensitive.
function linkedInTextPattern(text) {
  const start = [...compactLinkedInText(text)].slice(0, 60).join('');
  return new RegExp([...start].map((ch) => ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'));
}
function normalLinkedInText(value) { return String(value || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(); }
const linkedInVisibleEditorSelector = '[contenteditable="true"][role="textbox"]:visible, .ql-editor[contenteditable="true"]:visible';

async function linkedInPostEditor(page) {
  // The feed can retain an inline comment field or an earlier, covered composer
  // after the "Start a post" dialog opens. Choosing the global last editable
  // element means we can type into one of those fields and then (correctly)
  // refuse to submit because the post dialog is still empty. Prefer an editor
  // inside the active dialog and only use the page-wide selector for LinkedIn
  // variants that do not expose a dialog role.
  const dialogEditor = page.locator('[role="dialog"]:visible').last().locator(linkedInVisibleEditorSelector).last();
  if (await dialogEditor.isVisible().catch(() => false)) return dialogEditor;

  const modal = page.locator('.artdeco-modal:visible, .share-box-v2__modal:visible').last();
  const modalEditor = modal.locator(linkedInVisibleEditorSelector).last();
  if (await modalEditor.isVisible().catch(() => false)) return modalEditor;

  const editor = page.locator(linkedInVisibleEditorSelector).last();
  await editor.waitFor({ state: 'visible', timeout: 20000 });
  return editor;
}

async function enterLinkedInPostText(page, editor, text) {
  // LinkedIn's ProseMirror editor does not reliably update its internal state
  // from locator.fill(). Keyboard input follows the same event path as a user.
  const expected = normalLinkedInText(text);
  for (let pass = 0; pass < 2; pass += 1) {
    // Clicking is important here. focus() alone can leave Playwright's
    // keyboard target on the hidden feed composer during LinkedIn's modal
    // transition, even though the modal editor reports itself as visible.
    await editor.click({ timeout: 10000 });
    await editor.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await page.keyboard.insertText(text);
    for (let attempt = 0; attempt < 12; attempt += 1) {
      // Quill stores paragraphs as separate blocks. textContent joins adjacent
      // blocks without a delimiter, which makes a correctly-entered multi-line
      // post look like its sentences were run together. innerText reflects the
      // text LinkedIn actually renders and preserves those paragraph breaks.
      if (normalLinkedInText(await editor.innerText().catch(() => '')) === expected) return;
      await page.waitForTimeout(250);
    }
  }
  throw new Error('LinkedIn did not retain the post text in its composer. Nothing was submitted.');
}
async function linkedInPostArticle(page, url, expectedText = '') {
  if (!linkedInUrl(url)) throw new Error('Only an exact LinkedIn post URL can be changed.');
  await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 45000 });
  // Current LinkedIn post cards identify themselves with data-urn and do not
  // necessarily contain a /feed/update/ link. When we know the post text,
  // bind verification to it so a suggested-feed card cannot be mistaken for
  // the just-created post.
  const cards = page.locator(LINKEDIN_POST_CARD);
  const article = expectedText
    ? cards.filter({ hasText: linkedInTextPattern(expectedText) }).first()
    : cards.filter({ has: page.locator('[data-urn^="urn:li:activity:"]') }).first();
  await article.waitFor({ state: 'visible', timeout: 30000 });
  return article;
}
async function publishLinkedInPost(text) {
  const clean = String(text || '').trim(); if (!clean) throw new Error('Enter post text before publishing.');
  const ctx = await browser(); const page = await ctx.newPage(); let clicked = false;
  const createdActivityUrns = [];
  const responseListener = (response) => {
    if (!/linkedin\.com\/voyager\/api\/.*(?:feed|ugc|share)/i.test(response.url())) return;
    response.json().then((body) => { const urn = linkedInActivityUrn(body); if (urn) createdActivityUrns.push(urn); }).catch(() => {});
  };
  try {
    // The feed's “Start a post” card is currently an anchor to this route.
    // Its click handler can be swallowed by LinkedIn's feed hydration, leaving
    // the page on the feed and making us select an unrelated editable field.
    // Opening the first-party composer route directly is the same destination
    // and gives the post dialog a stable, scoped editor.
    await page.goto('https://www.linkedin.com/preload/sharebox/', { waitUntil: 'domcontentloaded', timeout: 45000 });
    const editor = await linkedInPostEditor(page); await enterLinkedInPostText(page, editor, clean);
    const publish = page.getByRole('button', { name: /^post$/i }).last(); await publish.waitFor({ state: 'visible', timeout: 15000 });
    for (let attempt = 0; attempt < 24 && !await publish.isEnabled().catch(() => false); attempt += 1) await page.waitForTimeout(250);
    if (!await publish.isEnabled()) throw new Error('LinkedIn has Post disabled after the composer received the text. Check account restrictions or complete any required visibility setting.');
    page.on('response', responseListener);
    await publish.click({ timeout: 15000 }); clicked = true;
    let url = '';
    for (let attempt = 0; attempt < 40 && !url; attempt += 1) {
      const urn = createdActivityUrns[createdActivityUrns.length - 1];
      if (urn) url = `https://www.linkedin.com/feed/update/${urn}/`;
      if (!url) await page.waitForTimeout(250);
    }
    if (!url) url = await linkedInPostUrlFromCard(page, clean);
    if (!url || !linkedInUrl(url)) { const error = new Error('LinkedIn accepted the post, but its exact URL could not be captured. Check LinkedIn before posting again.'); error.submissionPhase = 'submit_clicked'; throw error; }
    const article = await linkedInPostArticle(page, url, clean);
    if (!linkedInTextContains(await article.innerText(), clean)) { const error = new Error('LinkedIn returned a post URL but the content could not be verified.'); error.submissionPhase = 'verification'; throw error; }
    return { ok: true, url, verified: true };
  } catch (error) { if (clicked && !error.submissionPhase) error.submissionPhase = 'submit_clicked'; throw error; }
  finally { page.off('response', responseListener); await saveSession().catch(() => {}); await page.close().catch(() => {}); }
}
async function editLinkedInPost(url, oldText, newText) {
  const clean = String(newText || '').trim(); if (!clean) throw new Error('Enter replacement post text.');
  const ctx = await browser(); const page = await ctx.newPage();
  try {
    const article = await linkedInPostArticle(page, url, oldText);
    if (oldText && !linkedInTextContains(await article.innerText(), oldText)) throw new Error('The live LinkedIn post no longer matches the saved content. Nothing was edited.');
    await article.getByRole('button', { name: /more actions/i }).click({ timeout: 15000 });
    await page.getByText(/^edit post$/i).last().click({ timeout: 15000 });
    const editor = await linkedInPostEditor(page);
    await enterLinkedInPostText(page, editor, clean);
    const save = page.getByRole('button', { name: /^(?:save|post)$/i }).last(); if (!await save.isEnabled()) throw new Error('LinkedIn has Save disabled.'); await save.click({ timeout: 15000 });
    await page.waitForTimeout(1500); const verified = await linkedInPostArticle(page, url, clean);
    if (!linkedInTextContains(await verified.innerText(), clean)) throw new Error('LinkedIn did not show the edited content.');
    return { ok: true, url, verified: true };
  } finally { await saveSession().catch(() => {}); await page.close().catch(() => {}); }
}
async function deleteLinkedInPost(url, expectedText = '') {
  const ctx = await browser(); const page = await ctx.newPage();
  try {
    const article = await linkedInPostArticle(page, url, expectedText);
    if (expectedText && !linkedInTextContains(await article.innerText(), expectedText)) throw new Error('The live LinkedIn post no longer matches the saved content. Nothing was deleted.');
    // LinkedIn's current layout: "Open control menu for post by …" (older: "More actions").
    const menu = article.locator('button[aria-label^="Open control menu"], button[aria-label*="more actions" i]').first();
    await menu.waitFor({ state: 'visible', timeout: 20000 });
    await menu.locator('[data-dynamic-icon-loading]').waitFor({ state: 'hidden', timeout: 20000 }).catch(() => {});
    await menu.click({ timeout: 15000 });
    await page.getByText(/^delete post$/i).last().click({ timeout: 15000 });
    await page.getByRole('button', { name: /^delete$/i }).last().click({ timeout: 15000 }); await page.waitForTimeout(1500);
    if (await page.locator(LINKEDIN_POST_CARD).filter({ hasText: linkedInTextPattern(expectedText) }).first().isVisible().catch(() => false)) throw new Error('LinkedIn still shows the post after deletion.');
    return { ok: true, url };
  } finally { await saveSession().catch(() => {}); await page.close().catch(() => {}); }
}
async function comment(platform, url, commentText) {
  const limit = commentLengthLimit(platform);
  if (!commentText || !commentText.trim()) throw new Error('Enter a comment before posting.');
  if (limit && commentText.length > limit) throw new Error(`This comment exceeds the ${limit}-character ${platform === 'linkedin' ? 'LinkedIn' : 'Reddit'} limit.`);
  const started = Date.now();
  const seconds = () => Math.round((Date.now() - started) / 100) / 10;
  const ctx = await browser(); const page = await ctx.newPage();
  let opened = 0; let submitted = 0;
  // Analytics: the new comment's own ID is read after posting (see
  // commentIdentity). LinkedIn needs our profile for that (cached).
  const profile = platform === 'linkedin' ? await engagement.linkedInProfileId(page).catch(() => '') : '';
  const created = [];
  const onCreated = (response) => { if (isXCreateTweetResponse(response)) response.json().then((b) => created.push(b)).catch(() => {}); };
  if (platform === 'x') page.on('response', onCreated);
  try {
    await page.goto(url, { waitUntil: platform === 'linkedin' ? 'domcontentloaded' : 'commit', timeout: 45000 });
    opened = seconds();
    const visibleCount = async () => page.getByText(commentText.trim()).evaluateAll((nodes) => nodes.filter((node) => node.checkVisibility() && !node.closest('[contenteditable="true"], .ql-clipboard, shreddit-comment-composer, comment-composer-host')).length).catch(() => 0);
    const before = await visibleCount();
    const earlier = await existingCommentIds(platform, page, url, commentText, profile).catch(() => []);
    if (platform === 'reddit') {
      const go = page.getByRole('button', { name: /go to comments/i }).first(); if (await go.isVisible().catch(() => false)) await go.click();
      const editor = page.locator('[contenteditable="true"][role="textbox"][aria-placeholder="Join the conversation"]:visible, textarea[placeholder="Join the conversation"]:visible').first();
      if (!await editor.isVisible().catch(() => false)) await page.locator('comment-composer-host faceplate-textarea-input[data-testid="trigger-button"]').first().click().catch(() => {});
      await editor.waitFor({ state: 'visible', timeout: 10000 }); await editor.fill(commentText);
      await page.locator('#comment-composer-submit-button:visible').first().click({ timeout: 10000 });
    } else if (platform === 'x') {
      if (!xPostUrl(url)) throw new Error('Only an exact X post URL can be used.');
      const statusPath = new URL(url).pathname;
      const article = page.locator(`article[data-testid="tweet"]:has(a[href="${statusPath}"])`).first();
      await article.waitFor({ state: 'visible', timeout: 30000 }).catch(() => {
        throw new Error('The exact X post could not be matched on the opened permalink. Nothing was submitted.');
      });
      await article.locator('[data-testid="reply"]').first().click({ timeout: 15000 });
      const editor = await xReplyEditor(page);
      await submitXReply(page, editor, commentText);
    } else {
      if (!linkedInUrl(url)) throw new Error('Only a LinkedIn post URL can be used.');
      const card = page.locator('body');
      const editor = card.locator('.comments-comment-box__form .ql-editor[contenteditable="true"]:visible, .comments-comment-box__form [contenteditable="true"]:not(.ql-clipboard):visible, div[contenteditable="true"][role="textbox"]:not(.ql-clipboard):visible').first();
      if (!await editor.isVisible().catch(() => false)) {
        await card.getByRole('button', { name: /^comment$/i }).first().click({ timeout: 15000 }).catch(() => {});
      }
      await editor.waitFor({ state: 'visible', timeout: 35000 });
      await editor.fill(commentText);
      await editor.dispatchEvent('input').catch(() => {});
      await page.waitForTimeout(500);
      const composer = editor.locator('xpath=ancestor::*[contains(@class, "comments-comment-box") or self::form][1]');
      const submitBtn = (await composer.count()) ? composer.getByRole('button', { name: /^(?:comment|post)$/i }).last() : card.getByRole('button', { name: /^(?:comment|post)$/i }).last();
      await submitBtn.click({ timeout: 10000 });
    }
    submitted = seconds();
    // Check often: the comment usually shows within a second of submitting.
    // Same overall limit as before (about 7.5 seconds).
    for (let attempt = 0; attempt < 30; attempt += 1) {
      await page.waitForTimeout(250);
      if (await visibleCount() > before) {
        console.log(`[${platform} comment] post opened in ${opened}s, submitted at ${submitted}s, visible at ${seconds()}s`);
        // Best effort, never fails the posted comment.
        const identity = await commentIdentity(platform, page, { url, text: commentText, profile, earlier, created }).catch(() => null);
        if (identity) console.log(`[${platform} comment] comment ID ${identity.commentId}`);
        else console.log(`[${platform} comment] comment ID not found for sure; analytics will look for it later`);
        return { ok: true, verified: true, ...(identity || {}) };
      }
    }
    const label = platform === 'linkedin' ? 'LinkedIn' : platform === 'reddit' ? 'Reddit' : 'X';
    console.log(`[${platform} comment] post opened in ${opened}s, submitted at ${submitted}s, not visible by ${seconds()}s`);
    throw new Error(`${label} did not render the new comment after submission; it was not marked as posted.`);
  } finally {
    page.off('response', onCreated);
    // Report the result right away; saving the session and closing the
    // window happen after it.
    saveSession().catch(() => {}).finally(() => page.close().catch(() => {}));
  }
}

// Analytics: our comments with this text that were already there before
// posting, so an identical earlier comment is never taken for the new one.
async function existingCommentIds(platform, page, url, text, profile) {
  if (platform === 'linkedin') return profile ? engagement.findLinkedInComments(page, { text, profile }) : [];
  if (platform === 'reddit') {
    const post = (/\/comments\/([a-z0-9]+)/i.exec(url) || [])[1];
    const user = await engagement.redditUser(page);
    if (!post || !user) return [];
    const tree = await engagement.redditGet(page, `/comments/${post}.json?raw_json=1&limit=500&sort=new`);
    return engagement.findRedditComments(tree.body, { text, user }).map((c) => c.id);
  }
  return [];
}

// The new comment's own ID and link: our account, the exact text, not one of
// the earlier ones, and exactly one match. X: from X's own reply response.
async function commentIdentity(platform, page, { url, text, profile, earlier, created }) {
  if (platform === 'x') {
    const parentId = xStatusId(url);
    for (let i = 0; i < 12 && !created.length; i += 1) await page.waitForTimeout(250);
    const tweets = new Map();
    for (const body of created) engagement.xTweetsFromPayload(body, tweets);
    const handle = await engagement.xHandle(page).catch(() => '');
    const m = engagement.findXReply(tweets, { text, handle, parentId });
    return m.length === 1 ? { commentId: `x:${m[0].id}`, commentUrl: `https://x.com/${handle}/status/${m[0].id}` } : null;
  }
  if (platform === 'linkedin') {
    if (!profile) return null;
    for (let i = 0; i < 8; i += 1) {
      const fresh = (await engagement.findLinkedInComments(page, { text, profile })).filter((u) => !earlier.includes(u));
      if (fresh.length === 1) return { commentId: fresh[0], commentUrl: engagement.linkedInCommentUrl(fresh[0]) };
      if (fresh.length > 1) return null;
      await page.waitForTimeout(500);
    }
    return null;
  }
  const post = (/\/comments\/([a-z0-9]+)/i.exec(url) || [])[1];
  const user = await engagement.redditUser(page);
  if (!post || !user) return null;
  for (let i = 0; i < 3; i += 1) {
    const tree = await engagement.redditGet(page, `/comments/${post}.json?raw_json=1&limit=500&sort=new`);
    const fresh = engagement.findRedditComments(tree.body, { text, user, exclude: earlier });
    if (fresh.length === 1) return { commentId: fresh[0].id, commentUrl: fresh[0].url };
    if (fresh.length > 1) return null;
    await page.waitForTimeout(1500);
  }
  return null;
}
module.exports = { xEmptySearchState, linkedInCountLabels, readRedditSearchPage, buildRedditClassicSearchUrl, connect, logout, cleanupPersistentPages, closeCdpPageTargets, connectOverCdp, platformFromUrl, redditSearch, linkedInSearch, linkedInSearchMany, xSearch, collectScrollPasses, runLinkedInQueries, linkedInProfile, linkedInPermalinksFromPayload, openLinkedInSearch, buildLinkedInSearchUrl, buildRedditSearchUrl, buildXSearchUrl, expandXPostText, xDetailPostText, hydrateXPostBodies, collectXNoteTweetTexts, captureXSearchTexts, extractXArticles, xStatusId, linkedInUrl, xPostUrl, redditPostUrl, comment, commentLengthLimit, xReplyEditor, submitXReply, xPostComposerEditor, submitXPost, createdTweetFromPayload, verifyXPublishedPost, deleteXPost, publishXPost, publishRedditPost, deleteRedditPost, publishLinkedInPost, editLinkedInPost, deleteLinkedInPost, strict, trackEligibility, status, connectionStatus, connectionsFromCookies, redditSessionFromHtml, verifiedConnections, verifyConnection, cdpEndpoint };
