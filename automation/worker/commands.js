// Worker commands. From the POC's src/worker.js (Electron mode); the calls
// into browser.js are unchanged. New here: verifyRedditPost, and
// findRedditPost reports failed Reddit requests instead of "not found".
const social = require('../vendor/browser.js');
const redditSession = require('./reddit-session');
const engagementCollectors = require('../vendor/engagement.js');

const { fail, LABEL } = redditSession;
const statePath = process.env.SOCIAL_SESSION_STATE;
// LinkedIn discovery is hidden, as all other automation is. A developer can
// watch it by starting the app with JSD_SHOW_LINKEDIN_DISCOVERY=1.
const SHOW_LINKEDIN_DISCOVERY = process.env.JSD_SHOW_LINKEDIN_DISCOVERY === '1';

module.exports = function commandsFor({ platform, electron }) {
  const { redditStatus, requireSession } = redditSession({ social, statePath });
  // Each worker serves exactly one platform (its own Electron session).
  const own = (p) => (p === undefined || p === platform ? platform : fail(`This worker serves ${LABEL[platform]}, not "${p}".`, 'BAD_INPUT'));

  // browser.js search functions filter with strictRelevance, which needs at
  // least one keyword group. Default: any word from the search phrases.
  function productFor(queries, mustContain) {
    const groups = (mustContain || []).map((line) => line.split(',').map((s) => s.trim()).filter(Boolean)).filter((g) => g.length);
    const words = [...new Set(queries.join(' ').toLowerCase().split(/\s+/).filter((w) => w.length > 2))];
    return { id: 'jsd', searchQueries: queries, requiredKeywordGroups: groups.length ? groups : [words], excludeKeywords: [], matchingMode: 'strict' };
  }
  function linkedInRelativeTime(body) {
    const m = String(body || '').match(/\n\s*(\d+\s*(?:s|m|h|d|w|mo|y)[a-z]*)\s*•/i);
    return m ? m[1].replace(/\s+/g, '') : '';
  }
  function normalize(post) {
    return {
      platform, url: post.url || '', title: post.title || '', body: post.body || '',
      author: post.author || '', headline: post.profileHeadline || '', community: post.subreddit || '',
      postedAt: post.postedAt || '', relativeTime: platform === 'linkedin' ? linkedInRelativeTime(post.body) : '',
      query: post.query || '',
      counts: post.counts || null, // X: from the post's buttons (extractXArticles)
      fullText: !!post.fullText,   // Reddit: the post's own text from the classic search page
    };
  }

  // Runs fn in a fresh hidden Reddit page that has loaded reddit.com, so
  // fetch() uses the signed-in Electron session (Reddit answers 403 without it).
  async function onRedditPage(fn, arg) {
    const { chromium } = require('playwright');
    const browser = await chromium.launch({ headless: false });
    try {
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
      return await page.evaluate(fn, arg);
    } finally { await browser.close().catch(() => {}); }
  }

  // Runs fn in a fresh page of this platform's session (a hidden window).
  async function onPage(fn) {
    const { chromium } = require('playwright');
    const browser = await chromium.launch({ headless: false });
    try {
      const page = await (await browser.newContext()).newPage();
      return await fn(page);
    } finally { await browser.close().catch(() => {}); }
  }

  const commands = {
    async ping() { return { ok: true, platform }; },

    async status() {
      if (platform === 'reddit') {
        const reddit = await redditStatus();
        return { connected: reddit.state === 'logged-in' ? true : reddit.state === 'blocked' ? 'blocked' : false, detail: reddit };
      }
      const connections = await social.connectionStatus();
      return { connected: !!connections[platform] };
    },

    // `keywords` (optional): a project's keyword groups, exclusions and
    // matching mode. Without it, any word of the search phrases (and the
    // "must contain" lines) is required, as before.
    async discover({ platform: p, queries = [], mustContain = [], filters = {}, limit = 10, keywords = null }) {
      limit = Math.min(20, Math.max(1, Math.round(Number(limit)) || 10)); // at most 20 posts per phrase (MAX_POSTS_PER_PHRASE)
      own(p);
      const list = queries.map((q) => String(q).trim()).filter(Boolean);
      if (!list.length) fail('Enter at least one search phrase.', 'BAD_INPUT');
      await requireSession(platform);
      const base = productFor(list, mustContain);
      const groups = keywords && Array.isArray(keywords.requiredKeywordGroups) ? keywords.requiredKeywordGroups.filter((g) => Array.isArray(g) && g.length) : [];
      const product = keywords ? {
        ...base,
        requiredKeywordGroups: groups.length ? groups : base.requiredKeywordGroups,
        excludeKeywords: Array.isArray(keywords.excludeKeywords) ? keywords.excludeKeywords : [],
        matchingMode: ['high_recall', 'ai'].includes(keywords.matchingMode) ? keywords.matchingMode : 'strict',
      } : base;
      const started = Date.now();
      const eligibility = social.trackEligibility(product);
      let posts = [];
      const empty = []; // X phrases with no posts, and what X showed
      if (platform === 'linkedin') {
        electron.setShowWindows(SHOW_LINKEDIN_DISCOVERY);
        try {
          posts = await social.linkedInSearchMany(list, product, { datePosted: filters.datePosted || '' });
        } finally { electron.setShowWindows(false); }
      } else {
        for (const query of list) {
          const report = {};
          const found = platform === 'reddit'
            ? await social.redditSearch(query, product, { sort: filters.sort || 'relevance', time: filters.time || 'week', limit })
            : await social.xSearch(query, product, { order: filters.order || 'latest', time: filters.time || 'all', limit, report });
          if (platform === 'x' && report.shown) empty.push({ phrase: query, shown: report.shown });
          posts.push(...found);
        }
      }
      const unique = new Map(posts.map((post) => [post.url, normalize(post)]));
      const tally = eligibility();
      const why = Object.entries(tally.reasons).map(([reason, n]) => `${n} ${reason}`).join('; ') || 'none';
      console.log(`[${platform} discovery] ${tally.found} found, ${tally.kept} kept, ${tally.found - tally.kept} left out (${why})`);
      return { posts: [...unique.values()], ms: Date.now() - started, eligibility: tally, ...(empty.length ? { empty } : {}) };
    },

    async comment({ platform: p, url, text }) {
      own(p);
      if (!String(text || '').trim()) fail('Enter a comment first.', 'BAD_INPUT');
      await requireSession(platform);
      return social.comment(platform, url, String(text).trim());
    },

    // LinkedIn and X only. Reddit posts are published by the user in normal
    // Chrome (Reddit's filters remove posts made from automated browsers).
    async publish({ platform: p, text }) {
      own(p);
      if (platform === 'reddit') fail('Reddit posts are published by you in Chrome (Open draft in Chrome).', 'NOT_SUPPORTED');
      await requireSession(platform);
      if (platform === 'linkedin') return social.publishLinkedInPost(text);
      return social.publishXPost(text);
    },

    async editPost({ platform: p, url, oldText, newText }) {
      own(p);
      if (platform !== 'linkedin') fail('Editing is supported for LinkedIn posts only (X needs Premium; Reddit edit is not in the Growth Engine code).', 'NOT_SUPPORTED');
      await requireSession(platform);
      return social.editLinkedInPost(url, oldText, newText);
    },

    async deletePost({ platform: p, url, expected }) {
      own(p);
      await requireSession(platform);
      if (platform === 'linkedin') return social.deleteLinkedInPost(url, expected || '');
      if (platform === 'x') return social.deleteXPost(url, expected || '');
      return social.deleteRedditPost(url, expected || '');
    },

    // A Reddit post's current state, by its ID (t3_...). Read-only. Works
    // for any author's post, so the posting Chrome and this session may be
    // different accounts. Reddit's filters act after posting, so the app
    // checks again later.
    async verifyRedditPost({ thingId }) {
      if (platform !== 'reddit') fail('verifyRedditPost runs in the Reddit worker.', 'BAD_INPUT');
      const id = String(thingId || '').replace(/^t3_/i, '');
      if (!/^[a-z0-9]{3,12}$/i.test(id)) fail('Not a Reddit post ID.', 'BAD_INPUT');
      await requireSession('reddit');
      const r = await onRedditPage(async (fullId) => {
        const res = await fetch(`/api/info.json?raw_json=1&id=${fullId}`, { credentials: 'include' }).catch((e) => ({ ok: false, status: 0, error: String(e) }));
        if (!res.ok) return { http: res.status, error: res.error || '' };
        const body = await res.json();
        const post = body && body.data && body.data.children && body.data.children[0] && body.data.children[0].data;
        if (!post) return { http: res.status, found: false };
        return {
          http: res.status, found: true, id: post.name, subreddit: post.subreddit, title: post.title, author: post.author,
          permalink: post.permalink, createdUtc: post.created_utc,
          removedBy: post.removed_by_category || (post.selftext === '[removed]' ? 'removed' : ''),
          deleted: post.selftext === '[deleted]' || post.author === '[deleted]',
        };
      }, `t3_${id}`);
      if (!r.http || r.http >= 400) fail(`Reddit did not answer the post check (HTTP ${r.http || 'error'}${r.error ? `: ${r.error}` : ''}).`, 'REDDIT_CHECK_FAILED');
      if (!r.found) return { found: false, thingId: `t3_${id}` };
      return { ...r, url: `https://www.reddit.com${r.permalink}`.replace(/\/$/, '') };
    },

    // Upvotes, comment counts and exact posting times for discovered Reddit
    // posts, by ID: one read-only request per 100 posts.
    async redditCounts({ ids = [] }) {
      if (platform !== 'reddit') fail('redditCounts runs in the Reddit worker.', 'BAD_INPUT');
      const list = [...new Set(ids.map(String).filter((id) => /^t3_[a-z0-9]{3,12}$/i.test(id)))].slice(0, 1000);
      if (!list.length) return { posts: {} };
      await requireSession('reddit');
      const batches = [];
      for (let i = 0; i < list.length; i += 100) batches.push(list.slice(i, i + 100));
      const r = await onRedditPage(async (groups) => {
        const out = {};
        const failures = [];
        for (const group of groups) {
          const res = await fetch(`/api/info.json?raw_json=1&id=${group.join(',')}`, { credentials: 'include' }).catch(() => ({ ok: false, status: 0 }));
          if (!res.ok) { failures.push(res.status); continue; }
          const body = await res.json();
          for (const child of (body && body.data && body.data.children) || []) {
            const d = child.data || {};
            // text and author: Reddit's search page shows only a card (subreddit, age, title), so discovery takes the post itself from here.
            out[d.name] = { score: d.score, comments: d.num_comments, createdUtc: d.created_utc, removedBy: d.removed_by_category || '', text: typeof d.selftext === 'string' ? d.selftext : '', author: d.author || '' };
          }
        }
        return { out, failures };
      }, batches);
      if (!Object.keys(r.out).length && r.failures.length) fail(`Reddit did not answer the counts request (HTTP ${r.failures.join(', ')}).`, 'REDDIT_CHECK_FAILED');
      return { posts: r.out };
    },

    // Fallback when the post ID is unknown: find a post by subreddit and title,
    // newest first, in the signed-in user's submissions (which list it even if
    // Reddit removed it), then in the subreddit's new posts.
    async findRedditPost({ subreddit, title, since = 0 }) {
      if (platform !== 'reddit') fail('findRedditPost runs in the Reddit worker.', 'BAD_INPUT');
      const community = String(subreddit || '').replace(/^r\//i, '').trim();
      const wanted = String(title || '').replace(/\s+/g, ' ').trim();
      if (!/^[A-Za-z0-9_]{3,21}$/.test(community) || !wanted) fail('A subreddit and title are needed to find the post.', 'BAD_INPUT');
      await requireSession('reddit');
      const r = await onRedditPage(async ({ community, wanted, since }) => {
        const failures = [];
        const get = async (url) => {
          try { const res = await fetch(url, { credentials: 'include' }); if (res.ok) return await res.json(); failures.push(`${url.split('?')[0]}: HTTP ${res.status}`); } catch (e) { failures.push(`${url.split('?')[0]}: ${e}`); }
          return null;
        };
        const me = await get('/api/me.json?raw_json=1');
        const user = (me && me.data && me.data.name) || '';
        const lists = [`/r/${encodeURIComponent(community)}/new.json?limit=50&raw_json=1`];
        if (user) lists.unshift(`/user/${encodeURIComponent(user)}/submitted.json?sort=new&limit=25&raw_json=1`);
        let answered = 0;
        for (const url of lists) {
          const listing = await get(url);
          if (listing) answered += 1;
          for (const child of (listing && listing.data && listing.data.children) || []) {
            const p = child.data || {};
            if (String(p.subreddit || '').toLowerCase() !== community.toLowerCase()) continue;
            if (String(p.title || '').replace(/\s+/g, ' ').trim() !== wanted) continue;
            // Allow for clock differences; older posts with the same title are not this one.
            if (since && p.created_utc * 1000 < since - 5 * 60 * 1000) continue;
            return { found: true, thingId: p.name, url: `https://www.reddit.com${p.permalink}`.replace(/\/$/, ''), user };
          }
        }
        return { found: false, user, failures, answered };
      }, { community, wanted, since });
      if (!r.found && !r.answered) fail(`Reddit did not answer the lookup (${r.failures.join('; ')}).`, 'REDDIT_CHECK_FAILED');
      return r;
    },

    // Analytics (read-only, background): engagement on our own posts and
    // comments. `limit` is how many page loads (LinkedIn, X) or API requests
    // (Reddit) this job may use; the app keeps the daily budget.
    async engagement({ items = [], limit = 5 }) {
      const list = (Array.isArray(items) ? items : []).filter((i) => i && i.key && i.externalId && i.pageUrl);
      if (!list.length) return { results: [], used: 0 };
      await requireSession(platform);
      return onPage((page) => (platform === 'x' ? engagementCollectors.collectX(page, list, limit)
        : platform === 'linkedin' ? engagementCollectors.collectLinkedIn(page, list, limit)
        : engagementCollectors.collectReddit(page, list, limit)));
    },

    // Analytics: a comment of ours we have no ID for (posted by hand, or before
    // comment IDs were saved), among our account's comments on the post. Only
    // a sure match counts.
    async findComment({ postUrl, text, after, before, exclude }) {
      if (!postUrl || !String(text || '').trim()) fail('A post link and the comment text are needed.', 'BAD_INPUT');
      await requireSession(platform);
      return onPage((page) => engagementCollectors.findComment(platform, page, {
        postUrl, text: String(text), after: Number(after) || null, before: Number(before) || null, exclude: Array.isArray(exclude) ? exclude.map(String) : [],
      }));
    },

    // Writing style (T07): our own latest posts and comments, read-only, only
    // when the person asks (Learn or Refresh in Settings).
    async readHistory({ perKind }) {
      await requireSession(platform);
      return onPage((page) => engagementCollectors.readOwnHistory(platform, page, { perKind: Math.max(1, Math.min(50, Number(perKind) || 10)) }));
    },

    // Analytics: our LinkedIn or X posts published by hand (Copy & open) and
    // marked posted without a link, found among our latest posts by text.
    async findPosts({ wants, exclude }) {
      const list = (Array.isArray(wants) ? wants : []).filter((w) => w && w.key && String(w.text || '').trim());
      if (!list.length) return { results: [], used: 0 };
      await requireSession(platform);
      return onPage((page) => engagementCollectors.findOwnPosts(platform, page, { wants: list.map((w) => ({ key: String(w.key), text: String(w.text), after: Number(w.after) || null, before: Number(w.before) || null })), exclude: Array.isArray(exclude) ? exclude.map(String) : [] }));
    },

    // Health check (the POC's feasibility run, for this platform): is the
    // saved login there, does the site accept it, does a small search work?
    async healthCheck({ query = 'customer support software' }) {
      const started = Date.now();
      const saved = social.connectionsFromCookies(await electron.cookies());
      const row = { platform, savedLoginCookie: !!saved[platform] };
      try { await requireSession(platform); row.session = 'works'; } catch (e) {
        row.session = e.code === 'PLATFORM_BLOCKED' ? 'blocked by site'
          : (e.code === 'NOT_LOGGED_IN' && row.savedLoginCookie) ? 'login saved, but site rejected it'
          : e.code === 'NOT_LOGGED_IN' ? 'not connected' : `error: ${e.message}`;
      }
      if (row.session === 'works') {
        try {
          const r = await commands.discover({ platform, queries: [query], limit: 5 });
          row.search = `${r.posts.length} posts`;
          row.withFullText = r.posts.filter((p) => String(p.body || '').length > 40).length;
        } catch (e) { row.search = `${e.code || 'ERROR'}: ${e.message}`; }
      }
      row.seconds = Math.round((Date.now() - started) / 100) / 10;
      return row;
    },

    // What the site returns to this browser for a search page (login wall,
    // challenge, block). From the POC's diagnostics, one platform.
    async diagnostics() {
      const { chromium } = require('playwright');
      const browser = await chromium.launch({ headless: false });
      const targets = {
        linkedin: 'https://www.linkedin.com/search/results/content/?keywords=customer%20support',
        reddit: 'https://www.reddit.com/search/?q=customer%20support&type=link',
        x: 'https://x.com/search?q=customer%20support&f=live',
      };
      try {
        const page = await (await browser.newContext()).newPage();
        try {
          const response = await page.goto(targets[platform], { waitUntil: 'domcontentloaded', timeout: 30000 });
          await page.waitForTimeout(3000);
          const title = await page.title().catch(() => '');
          const finalUrl = page.url();
          const challenged = /prove your humanity|are you a robot|verify you are human|checkpoint|captcha/i.test(`${title} ${finalUrl}`);
          const loginWall = /authwall|\/login|i\/flow\/login|onboarding|mode=login/i.test(finalUrl);
          return { platform, httpStatus: response ? response.status() : null, finalUrl, title, outcome: challenged ? 'challenged' : loginWall ? 'login-wall' : 'loaded' };
        } catch (e) {
          return { platform, outcome: 'blocked', error: String(e.message || e).split('\n')[0] };
        }
      } finally { await browser.close().catch(() => {}); }
    },
  };
  return { commands, fail };
};
