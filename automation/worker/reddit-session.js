// Reddit and generic session checks. From the POC's src/worker.js
// (redditOnPage, redditStatus, requireSession), logic unchanged.
const fs = require('fs');

const LABEL = { linkedin: 'LinkedIn', reddit: 'Reddit', x: 'X' };
const fail = (message, code = '') => { throw Object.assign(new Error(message), { code }); };

module.exports = function redditSession({ social, statePath }) {
  // Reddit login check through a real page (the browser's own network stack).
  // browser.js checks Reddit with Playwright's HTTP client (ctx.request), which
  // did not recognise a fresh login in the POC. A 403 or challenge page is
  // reported as 'blocked', never worked around.
  async function redditOnPage(page) {
    return page.evaluate(async () => {
      const app = document.querySelector('shreddit-app');
      if (app && app.getAttribute('user-logged-in') === 'true') return { state: 'logged-in', via: 'page' };
      try {
        const res = await fetch('/', { credentials: 'include' });
        if (res.status >= 400) return { state: 'blocked', via: 'fetch', httpStatus: res.status };
        const html = await res.text();
        if (/<shreddit-app\b[^>]*\buser-logged-in\s*=\s*["']true["']/i.test(html)) return { state: 'logged-in', via: 'fetch' };
        if (/prove your humanity/i.test(html)) return { state: 'blocked', via: 'challenge' };
        return { state: 'logged-out', via: 'fetch' };
      } catch (e) { return { state: 'unknown', error: String(e) }; }
    }).catch((e) => ({ state: 'unknown', error: String(e.message || e) }));
  }

  async function redditStatus() {
    const { chromium } = require('playwright');
    const browser = await chromium.launch({ headless: false });
    try {
      const context = await browser.newContext({ ...(fs.existsSync(statePath) ? { storageState: statePath } : {}) });
      const page = await context.newPage();
      const response = await page.goto('https://www.reddit.com/', { waitUntil: 'domcontentloaded', timeout: 30000 }).catch(() => null);
      await page.waitForTimeout(2500);
      const title = await page.title().catch(() => '');
      const result = await redditOnPage(page);
      const challenged = /prove your humanity|are you a robot/i.test(title);
      if (result.state !== 'logged-in' && (!title || challenged || (response && response.status() >= 400))) {
        return { ...result, state: 'blocked', reason: challenged ? 'human-verification challenge' : 'empty or error page', title, httpStatus: result.httpStatus || (response && response.status()) };
      }
      return { ...result, title };
    } finally { await browser.close().catch(() => {}); }
  }

  async function requireSession(platform) {
    if (platform === 'reddit') {
      const r = await redditStatus();
      if (r.state === 'logged-in') return;
      if (r.state === 'blocked') fail(`Reddit rejected this browser (HTTP ${r.httpStatus || 403}).`, 'PLATFORM_BLOCKED');
      fail('Not signed in to Reddit. Connect Reddit on the Accounts page first.', 'NOT_LOGGED_IN');
    }
    let ok = false;
    try { ok = await social.verifyConnection(platform); } catch (e) { /* treated as not signed in */ }
    if (!ok) fail(`Not signed in to ${LABEL[platform]} (or ${LABEL[platform]} rejected this browser). Connect it on the Accounts page.`, 'NOT_LOGGED_IN');
  }

  return { redditOnPage, redditStatus, requireSession };
};
module.exports.fail = fail;
module.exports.LABEL = LABEL;
