// "Electron (test)" browser mode. Feasibility test only. Used in two
// processes: the app (sign-in windows, its copy of the sessions) and the
// automation host (automation-host.js: hidden windows, remote debugging).
//
// Instead of launching Google Chrome, pages run in the app's own Chromium:
//   - one persistent session per platform (partition persist:jg-<platform>),
//     so LinkedIn, Reddit and X logins are kept apart and survive restarts;
//   - a visible window only for signing in;
//   - hidden windows (show: false) for search, scrolling and commenting.
// The worker drives those pages with the existing Playwright code over CDP
// (see electron-adapter.js). Playwright cannot create pages in Electron
// (Target.createTarget is not supported), so the worker asks for a window
// here and attaches to it.
//
// Reddit uses a Chrome user agent without Electron's product token, and the
// worker adapter makes navigator.webdriver report false in its documents.
const { BrowserWindow, session } = require('electron');
const path = require('path');
const fs = require('fs');

const PLATFORMS = ['linkedin', 'reddit', 'x'];
const LOGIN_URL = { linkedin: 'https://www.linkedin.com/login', reddit: 'https://www.reddit.com/login/', x: 'https://x.com/i/flow/login' };
const WINDOW_SIZE = { width: 1440, height: 1000 };
// Chrome's own user agent for this system (Chrome reports these fixed OS
// strings on every macOS and Windows version).
const REDDIT_OS = process.platform === 'win32' ? 'Windows NT 10.0; Win64; x64' : 'Macintosh; Intel Mac OS X 10_15_7';
const REDDIT_USER_AGENT = `Mozilla/5.0 (${REDDIT_OS}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${process.versions.chrome} Safari/537.36`;

const partition = (platform) => `persist:jg-${platform}`;
// Electron grants every permission a page asks for (camera, microphone,
// location, notifications, ...) unless told otherwise; Chrome would ask the
// user. Nobody can answer in hidden windows, so these sessions deny all of
// them, except what the existing code grants explicitly (grantPermissions).
const configured = new Set();
function sessionFor(platform) {
  const ses = session.fromPartition(partition(platform));
  if (!configured.has(platform)) {
    configured.add(platform);
    // Match regular Chrome for Reddit without hard-coding a Chromium version.
    // Session-level configuration covers windows and session.fetch requests.
    if (platform === 'reddit') ses.setUserAgent(REDDIT_USER_AGENT);
    ses.setPermissionRequestHandler((wc, permission, callback) => callback(false));
    ses.setPermissionCheckHandler(() => false);
  }
  return ses;
}
let cdpEnabled = false;
const windows = new Map(); // token -> { win, child }

// Remote debugging (CDP) is how the worker's Playwright reaches the pages.
// Only the automation host switches it on (at its start-up), never the app.
// Port 0 = a free port, chosen by Chromium, on 127.0.0.1 only; it is read
// from the DevToolsActivePort file.
function enableCdp(app) {
  app.commandLine.appendSwitch('remote-debugging-port', '0');
  cdpEnabled = true;
}
async function cdpPort(app) {
  const file = path.join(app.getPath('userData'), 'DevToolsActivePort');
  for (let i = 0; i < 50 && !fs.existsSync(file); i += 1) await new Promise((r) => setTimeout(r, 100));
  return Number(fs.readFileSync(file, 'utf8').split('\n')[0]);
}

// ---- cookies: Electron <-> Playwright format ----
const toPlaywrightSameSite = { no_restriction: 'None', lax: 'Lax', strict: 'Strict', unspecified: 'Lax' };
const toElectronSameSite = { None: 'no_restriction', Lax: 'lax', Strict: 'strict' };
const toPlaywrightCookie = (c) => ({
  name: c.name, value: c.value, domain: c.domain, path: c.path || '/',
  expires: c.session || !c.expirationDate ? -1 : c.expirationDate,
  httpOnly: !!c.httpOnly, secure: !!c.secure, sameSite: toPlaywrightSameSite[c.sameSite] || 'Lax',
});
function cookieUrl(c) {
  const host = String(c.domain || '').replace(/^\./, '');
  return `${c.secure ? 'https' : 'http'}://${host}${c.path || '/'}`;
}
const hostMatches = (cookieDomain, url) => {
  const host = new URL(url).hostname;
  const d = String(cookieDomain || '').replace(/^\./, '');
  return host === d || host.endsWith(`.${d}`);
};
const pattern = (p) => (p && p.re !== undefined ? new RegExp(p.re, p.flags) : p);
const matches = (value, p) => (p === undefined || p === null ? true : p instanceof RegExp ? p.test(value) : value === p);

async function getCookies(platform, urls) {
  const all = await sessionFor(platform).cookies.get({});
  const list = urls && urls.length ? all.filter((c) => urls.some((u) => hostMatches(c.domain, u))) : all;
  return list.map(toPlaywrightCookie);
}
async function addCookies(platform, cookies) {
  const ses = sessionFor(platform);
  for (const c of cookies || []) {
    await ses.cookies.set({
      url: cookieUrl(c), name: c.name, value: c.value, path: c.path || '/',
      ...(String(c.domain || '').startsWith('.') ? { domain: c.domain } : {}),
      secure: !!c.secure, httpOnly: !!c.httpOnly,
      ...(c.expires && c.expires > 0 ? { expirationDate: c.expires } : {}),
      sameSite: toElectronSameSite[c.sameSite] || 'lax',
    });
  }
  await ses.cookies.flushStore();
  return { added: (cookies || []).length };
}
async function clearCookies(platform, { domain, name } = {}) {
  const ses = sessionFor(platform);
  const d = pattern(domain); const n = pattern(name);
  let removed = 0;
  for (const c of await ses.cookies.get({})) {
    if (!matches(String(c.domain || '').replace(/^\./, ''), d) && !matches(String(c.domain || ''), d)) continue;
    if (!matches(c.name, n)) continue;
    await ses.cookies.remove(cookieUrl(c), c.name); removed += 1;
  }
  await ses.cookies.flushStore();
  return { removed };
}

const LABELS = { linkedin: 'LinkedIn', reddit: 'Reddit', x: 'X' };

// ---- hidden windows ----
async function openHiddenWindow(platform, token, child, show = false) {
  sessionFor(platform);
  const win = new BrowserWindow({
    show: false, useContentSize: true, ...WINDOW_SIZE,
    webPreferences: { partition: partition(platform), backgroundThrottling: false, sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  windows.set(token, { win, child });
  win.on('closed', () => windows.delete(token));
  // The worker finds this page among the CDP targets by the token in its URL.
  await win.loadURL(`data:text/html;charset=utf-8,<title>${token}</title>`);
  // Development: JG_SHOW_AUTOMATION_WINDOWS=1 (npm run start:show) shows the
  // automation windows, without taking focus, to watch the jobs run.
  if (process.env.JG_SHOW_AUTOMATION_WINDOWS === '1') { win.setTitle(`Automation (${LABELS[platform] || platform}) - Growth Engine (developer view)`); win.showInactive(); }
  // The worker asked for a visible window (LinkedIn discovery, see
  // worker/commands.js): shown in front, without taking focus.
  else if (show) { win.setTitle(`${LABELS[platform] || platform} discovery - Growth Engine`); win.showInactive(); win.moveTop(); }
  return {};
}
function closeWindow(token) {
  const entry = windows.get(token);
  if (entry && !entry.win.isDestroyed()) entry.win.destroy();
  windows.delete(token);
  return {};
}
function closeWindowsOf(child) {
  for (const [token, entry] of windows) if (entry.child === child) closeWindow(token);
}

// HTTP with the platform's session (used by the existing code's
// context.request.get calls). Chromium's own network stack and cookies.
async function sessionFetch(platform, { url, method = 'GET', headers = {}, body, timeout = 30000 }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await sessionFor(platform).fetch(url, { method, headers, body, signal: controller.signal });
    return { url: res.url, status: res.status, headers: Object.fromEntries(res.headers.entries()), body: await res.text() };
  } finally { clearTimeout(timer); }
}

// The existing LinkedIn code grants clipboard access to linkedin.com.
const ELECTRON_PERMISSION = { 'clipboard-read': 'clipboard-read', 'clipboard-write': 'clipboard-sanitized-write' };
function grantPermissions(platform, { perms = [], origin }) {
  const allowed = new Set(perms.map((p) => ELECTRON_PERMISSION[p] || p));
  const ok = (permission, requestingOrigin) => allowed.has(permission) && (!origin || String(requestingOrigin || '').startsWith(origin));
  const ses = sessionFor(platform);
  ses.setPermissionRequestHandler((wc, permission, callback, details) => callback(ok(permission, details && (details.requestingUrl || details.securityOrigin))));
  ses.setPermissionCheckHandler((wc, permission, requestingOrigin) => ok(permission, requestingOrigin));
  return {};
}

// Requests from a worker (electron-adapter.js).
async function handle(app, child, platform, op, args = {}) {
  if (!PLATFORMS.includes(platform)) throw new Error('Unknown platform.');
  switch (op) {
    case 'endpoint': return { port: await cdpPort(app) };
    case 'open': return openHiddenWindow(platform, String(args.token), child, !!args.show);
    case 'close': return closeWindow(String(args.token));
    case 'cookies': return getCookies(platform, args.urls);
    case 'addCookies': return addCookies(platform, args.cookies);
    case 'clearCookies': return clearCookies(platform, args);
    case 'fetch': return sessionFetch(platform, args);
    case 'grantPermissions': return grantPermissions(platform, args);
    default: throw new Error(`Unknown Electron operation ${op}`);
  }
}

// ---- sign-in: a normal visible window with the platform's session ----
// The window closes by itself once the sign-in is confirmed. There is no
// callback or redirect for us (these are the sites' own login pages, not
// OAuth), so three signals have to agree:
//   1. the login cookie appeared or changed (cookie events, not polling);
//   2. the page has left the login flow (login / verification-code /
//      checkpoint pages keep the window open);
//   3. the session works: LinkedIn's own profile API answers, Reddit's page
//      says user-logged-in="true", X shows the account button.
// A failed or limited login never satisfies all three, so the window stays
// open and the user sees the site's message. Done / closing the window by
// hand still work.
const SIGN_IN = {
  linkedin: { hosts: ['linkedin.com'], cookie: 'li_at', inFlow: /^\/(login|checkpoint|uas|authwall|signup|m\/login)(\/|$)/i },
  reddit: { hosts: ['reddit.com'], cookie: 'reddit_session', inFlow: /^\/(login|register|account)(\/|$)/i },
  x: { hosts: ['x.com', 'twitter.com'], cookie: 'auth_token', inFlow: /^\/(i\/flow|account\/access|login|logout)(\/|$)/i, signedInPath: /^\/home(\/|$)/i },
};
// Tests point the sign-in window at a local page standing in for the site.
const testHost = () => { try { return new URL(process.env.JG_POC_TEST_LOGIN_URL).hostname; } catch (e) { return ''; } };
const onSite = (platform, url) => {
  let host = ''; try { host = new URL(url).hostname; } catch (e) { return false; }
  return [...SIGN_IN[platform].hosts, testHost()].filter(Boolean).some((h) => host === h || host.endsWith(`.${h}`));
};

// Signals 1 and 2 (pure, unit-tested): 'flow' = keep waiting,
// 'check' = run the working-session check (signal 3).
function signInStep({ platform, url, cookie, baseline }) {
  const rule = SIGN_IN[platform];
  if (!cookie || !onSite(platform, url)) return 'flow';
  let pathname = '/'; try { pathname = new URL(url).pathname; } catch (e) { return 'flow'; }
  if (rule.inFlow.test(pathname)) return 'flow';
  if (rule.signedInPath && !rule.signedInPath.test(pathname)) return 'flow';
  return cookie === baseline ? 'check-existing' : 'check';
}

// Signal 3: the session really works.
async function sessionWorks(platform, contents) {
  if (platform === 'linkedin') {
    if (testHost()) return contents.executeJavaScript('!!document.querySelector("[data-jg-test-signed-in]")');
    const ses = sessionFor(platform);
    let jsession = (await ses.cookies.get({ name: 'JSESSIONID' }))[0];
    if (!jsession) { await ses.fetch('https://www.linkedin.com/feed/').catch(() => {}); jsession = (await ses.cookies.get({ name: 'JSESSIONID' }))[0]; }
    const res = await ses.fetch('https://www.linkedin.com/voyager/api/me', {
      headers: { accept: 'application/vnd.linkedin.normalized+json+2.1', 'x-restli-protocol-version': '2.0.0', ...(jsession ? { 'csrf-token': String(jsession.value).replace(/^"|"$/g, '') } : {}) },
    });
    if (!res.ok) return false;
    const body = await res.json().catch(() => null);
    return !!(body && (body.data || (Array.isArray(body.included) && body.included.length)));
  }
  if (platform === 'reddit') return contents.executeJavaScript('(document.querySelector("shreddit-app") || {}).getAttribute ? document.querySelector("shreddit-app").getAttribute("user-logged-in") === "true" : !!document.querySelector("[data-jg-test-signed-in]")');
  return contents.executeJavaScript('!!document.querySelector(\'[data-testid="SideNav_AccountSwitcher_Button"]\')');
}

function openLoginWindow(platform, { onDetected, onClosed }) {
  const ses = sessionFor(platform);
  const rule = SIGN_IN[platform];
  const win = new BrowserWindow({
    width: 1100, height: 850, title: `Sign in to ${LABELS[platform] || platform} - Growth Engine`,
    webPreferences: { partition: partition(platform), sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  const current = async () => ((await ses.cookies.get({ name: rule.cookie }).catch(() => []))[0] || {}).value || '';
  let baseline = null; // login cookie value when the window opened
  let done = false;
  let checking = false;
  let timer = null;
  async function evaluate() {
    if (done || checking || win.isDestroyed() || baseline === null) return;
    checking = true;
    try {
      const step = signInStep({ platform, url: win.webContents.getURL(), cookie: await current(), baseline });
      if (step === 'flow') return;
      if (!await sessionWorks(platform, win.webContents).catch(() => false)) return;
      done = true;
      await ses.cookies.flushStore().catch(() => {});
      const already = step === 'check-existing';
      // A new sign-in closes the window by itself after a moment (closing it
      // hands the session to the automation host). A window opened while
      // already signed in stays open, so the person can switch accounts; they
      // close it themselves or with the app's Done button.
      const autoClose = !already;
      onDetected({ autoClose, already });
      if (autoClose) {
        setTimeout(() => {
          if (win.isDestroyed()) return;
          win.close();
          // A page that still blocks closing: the session is saved, so end it.
          setTimeout(() => { if (!win.isDestroyed()) win.destroy(); }, 3000);
        }, 1500);
      }
    } finally { checking = false; }
  }
  const soon = () => { clearTimeout(timer); timer = setTimeout(evaluate, 700); };
  const onCookie = (event, cookie, cause, removed) => { if (!removed && cookie.name === rule.cookie) soon(); };
  ses.cookies.on('changed', onCookie);
  for (const ev of ['did-navigate', 'did-navigate-in-page', 'did-finish-load']) win.webContents.on(ev, soon);
  // Single-page sites (X) draw the signed-in page a little after navigating.
  const slow = setInterval(evaluate, 2000);
  // The close button in a site's "leave page?" dialog must not block us.
  win.webContents.on('will-prevent-unload', (event) => { if (done) event.preventDefault(); });
  win.on('closed', async () => {
    clearInterval(slow); clearTimeout(timer);
    ses.cookies.removeListener('changed', onCookie);
    await ses.cookies.flushStore().catch(() => {});
    onClosed();
  });
  current().then((v) => { baseline = v; soon(); });
  win.loadURL(process.env.JG_POC_TEST_LOGIN_URL || LOGIN_URL[platform]);
  return win;
}

// Copy a platform's whole cookie jar between the app (sign-in windows) and
// the automation host, in Electron's own cookie format.
async function exportRaw(platform) { return sessionFor(platform).cookies.get({}); }
async function importRaw(platform, cookies) {
  const ses = sessionFor(platform);
  for (const c of await ses.cookies.get({})) await ses.cookies.remove(cookieUrl(c), c.name).catch(() => {});
  let added = 0;
  for (const c of cookies || []) {
    await ses.cookies.set({
      url: cookieUrl(c), name: c.name, value: c.value, path: c.path || '/',
      ...(c.hostOnly ? {} : { domain: c.domain }),
      secure: !!c.secure, httpOnly: !!c.httpOnly,
      ...(!c.session && c.expirationDate ? { expirationDate: c.expirationDate } : {}),
      sameSite: c.sameSite || 'unspecified',
    }).then(() => { added += 1; }, () => {});
  }
  await ses.cookies.flushStore();
  return { added, of: (cookies || []).length };
}

// Logout: the platform's session is its own, so all of its data goes.
async function clearSession(platform) {
  const ses = sessionFor(platform);
  const removed = (await ses.cookies.get({})).length;
  await ses.clearStorageData();
  await ses.cookies.flushStore().catch(() => {});
  return removed;
}

module.exports = {
  enableCdp, isCdpEnabled: () => cdpEnabled, handle, signInStep, closeWindowsOf, openLoginWindow, clearSession, exportRaw, importRaw,
  hiddenWindowCount: () => windows.size,
};
