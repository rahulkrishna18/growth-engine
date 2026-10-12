// "Electron (test)" browser mode, worker side. Feasibility test only.
//
// Gives the existing Playwright code (automation/browser.js, worker.js) a
// browser and context that live in the app's own Chromium, for one platform:
//   - pages: hidden windows the main process creates (Playwright cannot
//     create pages in Electron), reached over CDP and closed through it;
//   - cookies / request: the platform's own Electron session (Playwright's
//     context.cookies() would read the app's default session instead).
// The code that searches, scrolls, extracts and comments is unchanged.
const crypto = require('crypto');

function reportRedditWebdriverAsFalse() {
  Object.defineProperty(Navigator.prototype, 'webdriver', {
    configurable: true,
    get: () => false,
  });
}

module.exports = function electronBrowser(playwright, platform) {
  let seq = 0;
  const pending = new Map();
  process.on('message', (m) => {
    if (!m || m.type !== 'electron-res') return;
    const p = pending.get(m.id); if (!p) return;
    pending.delete(m.id);
    if (m.ok) p.resolve(m.value); else p.reject(new Error(m.error));
  });
  const call = (op, args = {}) => new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    process.send({ type: 'electron-req', id, op, args });
  });

  let cdp = null;
  const disconnectHandlers = new Set();
  async function connection() {
    if (cdp && cdp.isConnected()) return cdp;
    const { port } = await call('endpoint');
    cdp = await playwright.chromium.connectOverCDP(`http://127.0.0.1:${port}`);
    cdp.on('disconnected', () => { for (const cb of disconnectHandlers) cb(); });
    return cdp;
  }

  // Playwright-like response for the existing context.request.get() calls.
  const response = (r) => ({
    ok: () => r.status >= 200 && r.status < 300, status: () => r.status, url: () => r.url,
    headers: () => r.headers, text: async () => r.body, json: async () => JSON.parse(r.body),
  });
  const fetchVia = (method) => async (url, options = {}) => response(await call('fetch', {
    url, method, headers: options.headers || {}, body: options.data === undefined ? undefined : (typeof options.data === 'string' ? options.data : JSON.stringify(options.data)), timeout: options.timeout,
  }));
  const serial = (p) => (p instanceof RegExp ? { re: p.source, flags: p.flags } : p);

  // When on, new pages open in a visible window instead of a hidden one.
  let showWindows = false;
  const contexts = new Set();
  function makeContext() {
    const mine = new Set();
    const closeHandlers = new Set();
    const ctx = {
      async newPage() {
        const pw = (await connection()).contexts()[0];
        const token = `jgwin-${platform}-${crypto.randomUUID()}`;
        await call('open', { token, show: showWindows });
        let page = null;
        for (let i = 0; i < 100 && !page; i += 1) {
          page = pw.pages().find((p) => p.url().includes(token)) || null;
          if (!page) await new Promise((r) => setTimeout(r, 50));
        }
        if (!page) throw new Error('The hidden Electron window did not appear over CDP.');
        // Install this before the worker navigates away from the token page so
        // Reddit and every child frame see `navigator.webdriver === false`
        // from the beginning of document execution.
        if (platform === 'reddit') await page.addInitScript(reportRedditWebdriverAsFalse);
        mine.add(page);
        page.on('close', () => mine.delete(page));
        page.close = async () => { mine.delete(page); await call('close', { token }).catch(() => {}); };
        return page;
      },
      pages: () => [...mine].filter((p) => !p.isClosed()),
      cookies: async (urls) => call('cookies', { urls: urls === undefined ? null : [].concat(urls) }),
      addCookies: async (cookies) => { await call('addCookies', { cookies }); },
      clearCookies: async (options = {}) => { await call('clearCookies', { domain: serial(options.domain), name: serial(options.name) }); },
      // The session persists in its Electron partition; nothing is written.
      storageState: async () => ({ cookies: await ctx.cookies(), origins: [] }),
      request: { get: fetchVia('GET'), post: fetchVia('POST') },
      grantPermissions: async (perms, options = {}) => { await call('grantPermissions', { perms, origin: options.origin }); },
      newCDPSession: async (page) => (await connection()).contexts()[0].newCDPSession(page),
      on(event, cb) { if (event === 'close') closeHandlers.add(cb); return ctx; },
      once(event, cb) { if (event === 'close') closeHandlers.add(cb); return ctx; },
      // Closing a context only closes its own hidden windows.
      async close() {
        for (const p of [...mine]) await p.close().catch(() => {});
        contexts.delete(ctx);
        for (const cb of closeHandlers) cb();
      },
    };
    contexts.add(ctx);
    return ctx;
  }

  const browser = {
    newContext: async () => makeContext(),
    contexts: () => [...contexts],
    isConnected: () => !cdp || cdp.isConnected(),
    once(event, cb) { if (event === 'disconnected') disconnectHandlers.add(cb); return browser; },
    on(event, cb) { if (event === 'disconnected') disconnectHandlers.add(cb); return browser; },
    // Never closes Electron itself: only this worker's hidden windows.
    async close() { for (const c of [...contexts]) await c.close().catch(() => {}); },
    version: () => (cdp ? cdp.version() : ''),
  };
  return {
    browser, cookies: () => call('cookies', { urls: null }), closeAll: () => browser.close(),
    setShowWindows: (on) => { showWindows = !!on; },
  };
};
