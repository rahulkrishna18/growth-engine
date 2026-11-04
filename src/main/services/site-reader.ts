// Reads a product website for AI project setup: the home page and up to 7
// pages it links to (site-text.ts chooses them), each opened in a hidden,
// sandboxed window so pages built with JavaScript are read as a person sees
// them. Its own in-memory session (cleared after every read); no downloads,
// pop-ups, permissions, images, media or fonts; no private addresses.
// JSD_SITE_ALLOW_LOCAL=1 (test scripts, development only) allows 127.0.0.1.
import { app, BrowserWindow, session, type Session } from 'electron'
import { lookup } from 'node:dns/promises'
import type { Result } from '@shared/types'
import { log } from './logger'
import { MAX_PAGES, isBlockedHost, isLoopback, isPrivateAddress, normalizeSiteUrl, pickPages, tidyPages, type PageLink, type SitePage } from './site-text'

const PARTITION = 'jsd-site-reader'     // no "persist:": kept in memory only
const PAGE_TIMEOUT = 20_000
const TOTAL_TIMEOUT = 90_000
const SETTLE = 1_200                    // after load, for pages that render with JavaScript
const SLOW_SETTLE = 2_500               // once more when almost no text appeared yet
const DOM_GRACE = 4_000                 // after the document is ready, for the rest of the load
const BLOCKED_TYPES = new Set(['image', 'media', 'font', 'object', 'ping', 'cspReport', 'webSocket'])

const allowLoopback = (): boolean => !app.isPackaged && process.env.JSD_SITE_ALLOW_LOCAL === '1'
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const within = <T>(p: Promise<T>, ms: number): Promise<T> => Promise.race([p, sleep(ms).then(() => { throw new Error('it took too long to load') })])

let prepared: Session | null = null
function readerSession(): Session {
  if (prepared) return prepared
  const ses = session.fromPartition(PARTITION, { cache: false })
  ses.setUserAgent(app.userAgentFallback.replace(/\s(Electron|growth-engine|Growth Engine ?Social ?Desktop)\/\S+/gi, ''))
  ses.setPermissionRequestHandler((_wc, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.on('will-download', (e) => e.preventDefault())
  ses.webRequest.onBeforeRequest((details, callback) => {
    let cancel = BLOCKED_TYPES.has(details.resourceType)
    if (!cancel) {
      try {
        const u = new URL(details.url)
        if (u.protocol === 'http:' || u.protocol === 'https:') cancel = isBlockedHost(u.hostname, allowLoopback())
        else cancel = u.protocol !== 'data:' && u.protocol !== 'blob:'
      } catch { cancel = true }
    }
    callback({ cancel })
  })
  return (prepared = ses)
}

// The names a host has must all be public (an address typed as a name can
// still point inside the network).
async function publicHost(host: string): Promise<boolean> {
  if (allowLoopback() && isLoopback(host)) return true
  try {
    const addresses = await lookup(host.replace(/^\[|\]$/g, ''), { all: true })
    return addresses.length > 0 && addresses.every((a) => !isPrivateAddress(a.address))
  } catch { return false }
}

// Runs in the page: its links (menus included), then its readable text with
// scripts, menus, footers, forms and pop-ups taken out. The window is thrown
// away afterwards, so removing elements does no harm.
const EXTRACT = `(() => {
  const abs = (h) => { try { return new URL(h, location.href).href } catch { return '' } };
  const links = Array.from(document.querySelectorAll('a[href]')).slice(0, 500).map((a) => ({ href: abs(a.getAttribute('href') || ''), text: (a.textContent || '').trim().slice(0, 80) }));
  const meta = (n) => (document.querySelector('meta[name="' + n + '"], meta[property="' + n + '"]') || {}).content || '';
  document.querySelectorAll('script, style, noscript, svg, iframe, template, nav, footer, form, dialog, [role="dialog"], [aria-hidden="true"]').forEach((e) => e.remove());
  return { url: location.href, title: document.title || '', description: meta('description') || meta('og:description'), text: document.body ? document.body.innerText.slice(0, 60000) : '', links };
})()`

interface Extracted extends SitePage { links: PageLink[] }
type Opened = { ok: true; page: Extracted } | { ok: false; error: string }

async function openPage(win: BrowserWindow, url: string, signal?: AbortSignal): Promise<Opened> {
  let status = 0
  const onNavigate = (_e: unknown, _url: string, code: number): void => { status = code }
  win.webContents.on('did-navigate', onNavigate)
  try {
    // Marketing sites can keep loading trackers long after their text is there:
    // reading starts once the document is ready, or when the load finishes.
    const ready = new Promise<null>((resolve) => win.webContents.once('dom-ready', () => resolve(null)))
    const loaded = win.loadURL(url).then(() => null, (e: Error & { code?: string }) => e.code || e.message || 'failed')
    const timedOut = sleep(PAGE_TIMEOUT).then(() => 'TIMED_OUT')
    let failure = await Promise.race([loaded, ready, timedOut])
    if (failure === null) failure = await Promise.race([loaded, sleep(DOM_GRACE).then(() => null)]) // a little longer for the load itself
    if (signal?.aborted) return { ok: false, error: 'CANCELLED' }
    // A redirect inside the page can abort the first load; what is shown still counts.
    if (failure && failure !== 'ERR_ABORTED') return { ok: false, error: failure === 'TIMED_OUT' ? 'it took too long to load' : failure.replace(/^ERR_/, '').toLowerCase().replace(/_/g, ' ') }
    if (status >= 400) return { ok: false, error: `it answered with error ${status}` }
    await sleep(SETTLE)
    let page = await within(win.webContents.executeJavaScript(EXTRACT, true), PAGE_TIMEOUT) as Extracted
    if (page.text.trim().length < 300 && !signal?.aborted) {
      await sleep(SLOW_SETTLE)
      const links = page.links // the first pass took the menus out, and their links with them
      page = await within(win.webContents.executeJavaScript(EXTRACT, true), PAGE_TIMEOUT) as Extracted
      page.links = [...links, ...page.links]
    }
    return { ok: true, page }
  } catch (e) {
    return { ok: false, error: (e as Error)?.message || 'the page could not be read' }
  } finally {
    win.webContents.removeListener('did-navigate', onNavigate)
  }
}

export interface SiteRead { url: string; pages: SitePage[] }
export interface ReadOptions { signal?: AbortSignal; onPage?(page: { url: string; title: string }, read: number): void }

export async function readSite(raw: string, options: ReadOptions = {}): Promise<Result<SiteRead>> {
  const { signal, onPage } = options
  const start = normalizeSiteUrl(raw, allowLoopback())
  if (!start.ok) return start
  const home = start.value
  if (!await publicHost(home.hostname)) return { ok: false, error: `Could not find ${home.hostname}, or it is not a public website. Check the address.`, code: 'SITE_UNREACHABLE' }
  const ses = readerSession()
  const win = new BrowserWindow({
    show: false, width: 1280, height: 900,
    webPreferences: { session: ses, sandbox: true, contextIsolation: true, nodeIntegration: false, javascript: true, images: false, webgl: false, spellcheck: false, backgroundThrottling: false },
  })
  const abort = (): void => { if (!win.isDestroyed()) win.webContents.stop() }
  signal?.addEventListener('abort', abort)
  try {
    win.webContents.setAudioMuted(true)
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    const guard = (e: { preventDefault(): void }, target: string): void => {
      try { const u = new URL(target); if ((u.protocol !== 'http:' && u.protocol !== 'https:') || isBlockedHost(u.hostname, allowLoopback())) e.preventDefault() } catch { e.preventDefault() }
    }
    win.webContents.on('will-navigate', (e, target) => guard(e, target))
    win.webContents.on('will-redirect', (e, target) => guard(e, target))

    const deadline = Date.now() + TOTAL_TIMEOUT
    const first = await openPage(win, home.href, signal)
    if (signal?.aborted) return { ok: false, error: 'Stopped.', code: 'CANCELLED' }
    if (!first.ok) return { ok: false, error: `Could not read ${home.hostname}: ${first.error}. Some sites block automated visits; use manual setup instead.`, code: 'SITE_UNREACHABLE' }
    // After redirects (example.com → www.example.com/en) the site is where it landed.
    let landed = home
    try { landed = new URL(first.page.url) } catch { /* keep the typed address */ }
    const pages: SitePage[] = [first.page]
    onPage?.({ url: first.page.url, title: first.page.title }, 1)
    for (const href of pickPages(landed, first.page.links, MAX_PAGES - 1)) {
      if (signal?.aborted || Date.now() > deadline) break
      const r = await openPage(win, href, signal)
      if (!r.ok) { if (r.error !== 'CANCELLED') log(`[setup] skipped ${href}: ${r.error}`); continue }
      pages.push(r.page)
      onPage?.({ url: r.page.url, title: r.page.title }, pages.length)
    }
    if (signal?.aborted) return { ok: false, error: 'Stopped.', code: 'CANCELLED' }
    const tidy = tidyPages(pages.map(({ url, title, description, text }) => ({ url, title, description, text })))
    const chars = tidy.reduce((n, p) => n + p.text.length, 0)
    if (chars < 200) return { ok: false, error: `${landed.hostname} showed almost no readable text (it may block automated visits). Use manual setup instead.`, code: 'SITE_EMPTY' }
    log(`[setup] read ${tidy.length} pages from ${landed.hostname} (${chars} characters)`)
    return { ok: true, value: { url: landed.href, pages: tidy } }
  } finally {
    signal?.removeEventListener('abort', abort)
    if (!win.isDestroyed()) win.destroy()
    ses.clearStorageData().catch(() => undefined)
  }
}
