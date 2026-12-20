// End-to-end test of the built app without social accounts. Drives the real
// Electron window with a throwaway data folder, so saved sessions are never
// touched. Nothing is posted: Chrome is replaced by a stand-in
// (fixtures/fake-chrome.sh), sign-in windows load a local test page, and
// every write is attempted while signed out and must be refused.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-e2e-'))
const chromeLog = path.join(userData, 'fake-chrome-args.txt')
const results = []
const record = (id, name, pass, detail) => {
  const verdict = pass === 'INFO' ? 'INFO' : pass ? 'PASS' : 'FAIL'
  results.push({ id, name, verdict, detail })
  console.log(`${verdict === 'PASS' ? '✔' : verdict === 'INFO' ? '•' : '✘'} ${id} ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, timeout, every = 500) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(every)) { const v = await fn(); if (v) return v }
  return null
}
// A Chrome History database with one "post created" visit, as Chrome writes it.
function writeHistory(thingId, subreddit) {
  const dir = path.join(userData, 'chrome-profile', 'Default')
  fs.mkdirSync(dir, { recursive: true })
  const db = path.join(dir, 'History')
  const chromeTime = (BigInt(Date.now()) * 1000n + 11644473600000000n).toString()
  const url = `https://www.reddit.com/r/${subreddit}/?created=${thingId}&createdPostType=text`
  execFileSync('/usr/bin/sqlite3', [db, `create table if not exists urls(id integer primary key, url text); create table if not exists visits(id integer primary key, url integer, visit_time integer);
    insert into urls(url) values('${url}'); insert into visits(url, visit_time) values(last_insert_rowid(), ${chromeTime});`])
}

// Stand-in sign-in page: "Sign in" sets the LinkedIn login cookie and shows the
// signed-in marker that electron-mode.js checks in test mode.
const loginPage = http.createServer((req, res) => {
  res.writeHead(200, { 'content-type': 'text/html' })
  res.end('<title>Test sign-in page</title><p>test</p><button id="signin" onclick="document.cookie=\'li_at=test-session; path=/\'; document.body.insertAdjacentHTML(\'beforeend\', \'<i data-jg-test-signed-in></i>\')">Sign in</button>')
})
await new Promise((ok) => loginPage.listen(0, '127.0.0.1', ok))

const env = {
  ...process.env,
  JSD_USER_DATA: userData,
  JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh'),
  JSD_FAKE_CHROME_LOG: chromeLog,
  // electron-mode.js (reused) loads this instead of the sites' login pages.
  JG_POC_TEST_LOGIN_URL: `http://127.0.0.1:${loginPage.address().port}/feed/`,
}
delete env.ELECTRON_RUN_AS_NODE
// colorScheme: null — no Playwright override, so pages see the app's own light/dark setting.
const app = await electron.launch({ args: [root], env, colorScheme: null })
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  record('E1', 'App window opens', (await win.title()) === 'Growth Engine', await win.title())

  // First run: the administrator account (app sign-in arrived in Phase 2).
  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.fill('[data-setup-form] [data-name]', 'Test Admin')
  await win.fill('[data-setup-form] [data-email]', 'admin@example.com')
  await win.fill('[data-setup-form] [data-password]', 'correct horse 1!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'correct horse 1!')
  await win.click('[data-setup-form] [data-submit]')
  await win.waitForSelector('[data-user-name]', { timeout: 15000 })

  // Status checks run in the background automation host (Electron, no Dock icon).
  const settled = await until(async () => {
    const s = await win.evaluate(() => window.jsd.accounts.list())
    return s.every((a) => !['unknown', 'checking'].includes(a.state)) ? s : null
  }, 120000, 1000)
  record('E2', 'Accounts checked for all three platforms; none connected with an empty session', !!settled && settled.every((a) => a.state !== 'connected'),
    settled ? Object.fromEntries(settled.map((a) => [a.platform, a.state])) : 'did not settle')
  const logs = await win.evaluate(() => window.jsd.system.logs())
  record('E3', 'Automation host started in the background', logs.some((l) => /\[automation host\] ready/.test(l.text)), logs.find((l) => /automation host/.test(l.text))?.text)

  const modeUi = await win.evaluate(() => {
    const options = [...document.querySelectorAll('option')].map((o) => o.value.toLowerCase())
    return { modeOptions: options.filter((v) => ['headless', 'hidden', 'visible', 'electron'].includes(v)), text: /headless|hidden mode|visible mode|browser mode/i.test(document.body.innerText) }
  })
  record('E4', 'No browser mode selection anywhere in the UI', modeUi.modeOptions.length === 0 && !modeUi.text, modeUi)

  // Discover while signed out, through the UI.
  await win.click('[data-nav="search"]')
  await win.waitForSelector('[data-quick-queries]')
  const quick = await win.evaluate(() => { const form = document.querySelector('[data-quick-queries]').closest('form'); return { textareas: form.querySelectorAll('textarea').length, mustContain: /must contain/i.test(form.innerText) } })
  record('E5b', 'Quick search: only the search phrases box, no "Must contain"', quick.textareas === 1 && !quick.mustContain, quick)
  await win.click('[data-search]')
  const searchError = await win.waitForSelector('[data-search-error]', { timeout: 90000 }).then((e) => e.textContent()).catch(() => '')
  record('E5', 'Search while signed out is refused with a clear message', /not signed in|connect|rejected/i.test(searchError), searchError)

  const comment = await win.evaluate(() => window.jsd.jobs.run({ kind: 'comment', platform: 'linkedin', args: { url: 'https://www.linkedin.com/feed/update/urn:li:activity:1/', text: 'test, must not post' } }))
  record('E6', 'The app never comments itself: a comment job is refused (replies are copied and posted by the person)', !comment.ok && comment.code === 'BAD_INPUT', comment.error)
  const publish = await win.evaluate(() => window.jsd.jobs.run({ kind: 'publish', platform: 'x', args: { text: 'test, must not post' } }))
  record('E7', 'The app never publishes itself: a publish job is refused (posts are copied and published by the person)', !publish.ok && publish.code === 'BAD_INPUT', publish.error)
  const redditPublish = await win.evaluate(() => window.jsd.jobs.run({ kind: 'publish', platform: 'reddit', args: { text: 'x' } }))
  record('E8', 'Automated Reddit publishing does not exist (Reddit posts go through Chrome)', !redditPublish.ok && redditPublish.code === 'BAD_INPUT', redditPublish.error)
  const notAllowed = await win.evaluate(() => window.jsd.jobs.run({ kind: 'verifyRedditPost', platform: 'reddit', args: {} }))
  record('E9', 'The UI cannot start internal jobs directly', !notAllowed.ok && notAllowed.code === 'BAD_INPUT', notAllowed.error)

  // Sign-in window (loads the local test page instead of LinkedIn).
  await win.click('[data-nav="accounts"]')
  await win.click('[data-connect="linkedin"]')
  const signInWin = await app.waitForEvent('window', { timeout: 20000 }).catch(() => null)
  const banner = await win.waitForSelector('text=A sign-in window for LinkedIn is open', { timeout: 10000 }).then(() => true).catch(() => false)
  record('E10', 'Connect opens an in-app sign-in window and explains it', !!signInWin && banner, signInWin ? await signInWin.title() : 'no window')
  await win.click('text=Close window')
  const closed = await until(async () => (await win.evaluate(() => window.jsd.accounts.list())).every((a) => !a.signingIn), 20000)
  record('E11', 'Closing the sign-in window hands the session to the host and resumes', !!closed, logs.length)

  // Signing in: the window notices it and closes by itself (nobody clicks Close).
  // The messages shown on the Accounts page are recorded, since the "Signed in"
  // one is only up for the moment before the window closes.
  await win.evaluate(() => {
    window.__signInNotes = []
    new MutationObserver(() => {
      for (const t of document.body.innerText.match(/[^\n]*signed in to linkedin[^\n]*/gi) || []) if (!window.__signInNotes.includes(t)) window.__signInNotes.push(t)
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  })
  await win.click('[data-connect="linkedin"]')
  const loginWin = await app.waitForEvent('window', { timeout: 20000 }).catch(() => null)
  await loginWin?.click('#signin', { timeout: 10000 }).catch(() => {})
  const autoClosed = await until(async () => (await win.evaluate(() => window.jsd.accounts.list())).every((a) => !a.signingIn), 20000)
  const notes = await win.evaluate(() => window.__signInNotes)
  const noticed = notes.some((t) => /^Signed in to LinkedIn\. Saving and closing/.test(t))
  record('E11b', 'Signing in is detected and the sign-in window closes by itself', !!loginWin && noticed && !!autoClosed && loginWin.isClosed(), { noticed, autoClosed: !!autoClosed, windowClosed: loginWin?.isClosed() })

  // Reddit in Compose: Copy & open copies the post and opens Reddit's post page
  // with the title and body in the link (Open draft in Chrome is off for now).
  await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (url) => { globalThis.opened.push(url) } })
  await win.click('[data-nav="compose"]')
  await win.click('button:visible:has-text("Reddit")')
  await win.fill('[data-reddit-subreddit]', 'test')
  await win.fill('[data-reddit-title]', 'E2E title & more?')
  await win.fill('[data-reddit-body]', 'Line one\nLine two')
  const chromeButton = await win.locator('[data-reddit-open]').count()
  await win.click('[data-compose-copy-open="reddit"]')
  const redditOpened = await until(async () => (await app.evaluate(() => globalThis.opened)).find((u) => u.includes('reddit.com')), 5000)
  const ru = redditOpened ? new URL(redditOpened) : null
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText())
  // The HTML copy keeps the lines and the blank line when pasted into a rich editor.
  const clipHtml = await app.evaluate(async ({ clipboard }) => { const [item] = await clipboard.read(); return item?.types.includes('text/html') ? (await item.getType('text/html')).text() : '' })
  record('E11c', 'Reddit Copy & open: copies title and body (plain text and HTML with the paragraphs), opens r/test/submit with both filled in; no Open draft in Chrome button',
    chromeButton === 0 && ru?.pathname === '/r/test/submit' && ru.searchParams.get('title') === 'E2E title & more?' && ru.searchParams.get('text') === 'Line one\nLine two' && clip === 'E2E title & more?\n\nLine one\nLine two'
    && clipHtml.includes('<p>E2E title &amp; more?</p><p><br></p><p>Line one</p><p>Line two</p>') && await win.isVisible('[data-compose-copied="reddit"]'),
    { chromeButton, redditOpened, clip, clipHtml })

  // Mark as posted (Reddit Copy & open): recorded without a link (the card asks
  // for it), with a link (the post ID known); a wrong link refused; taken back.
  await win.click('[data-compose-mark-posted="reddit"]')
  const markedNotice = await win.textContent('[data-compose-posted="reddit"]', { timeout: 5000 }).catch(() => '')
  const handPost = await until(async () => (await win.evaluate(() => window.jsd.reddit.list())).find((p) => p.title === 'E2E title & more?' && p.status === 'unconfirmed' && !p.thingId), 5000)
  const emptied = (await win.inputValue('[data-reddit-title]')) === ''
  // The marked post counts: Copy & open now waits for the 10-minute gap between Reddit posts.
  const cooldown = await win.locator('[data-compose-copy-open="reddit"]').isDisabled()
  // A second one through the API (the gap is for publishing; marking is not blocked).
  const badMark = await win.evaluate(() => window.jsd.reddit.markedByHand({ subreddit: 'test', title: 'E2E linked post', text: '', flair: '', link: 'https://example.com/nope' }))
  const badLink = badMark.ok ? '' : badMark.error
  await win.evaluate(() => window.jsd.reddit.markedByHand({ subreddit: 'test', title: 'E2E linked post', text: '', flair: '', link: 'https://www.reddit.com/r/test/comments/abc123/e2e_linked_post/' }))
  const linked = await until(async () => (await win.evaluate(() => window.jsd.reddit.list())).find((p) => p.title === 'E2E linked post'), 5000)
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }) })
  await win.locator('[data-reddit-not-posted-after-all]').first().click()
  const takenBack = await until(async () => (await win.evaluate((id) => window.jsd.reddit.list().then((l) => l.find((p) => p.id === id)?.status), handPost?.id)) === 'cancelled', 5000)
  record('E11d', 'Reddit Mark as posted: recorded (no link: not confirmed, asks for the link; with a link: its ID); counts for the gap between posts; a wrong link refused; the form emptied; "Not posted after all" takes it back',
    /Marked as posted/.test(markedNotice) && !!handPost && /Paste its link/.test(handPost.note || '') && emptied && cooldown && /not a Reddit post link/.test(badLink)
    && linked?.thingId === 't3_abc123' && !!takenBack, { markedNotice, handPost: handPost && { status: handPost.status, note: handPost.note }, linked: linked && { status: linked.status, thingId: linked.thingId }, badLink, cooldown, takenBack })

  // Both taken back, so the Chrome draft below is not held by the gap between posts.
  if (linked) await win.evaluate((id) => window.jsd.reddit.cancel(id), linked.id)

  // The Chrome draft flow stays in the main process (no button for now): tested through the API.
  await win.evaluate(() => window.jsd.reddit.openDraft({ subreddit: 'test', title: 'E2E title & more?', text: 'Line one\nLine two', flair: '' }))
  const opened = await until(async () => (await win.evaluate(() => window.jsd.reddit.list())).find((p) => p.status === 'draft_open'), 10000)
  const args = await until(() => (fs.existsSync(chromeLog) ? fs.readFileSync(chromeLog, 'utf8').trim().split('\n') : null), 5000)
  const url = args && args.find((a) => a.startsWith('https://'))
  const parsed = url ? new URL(url) : null
  record('E12', 'Open draft starts Chrome with the app\'s profile and the draft in the link',
    !!opened && !!args && args.includes(`--user-data-dir=${path.join(userData, 'chrome-profile')}`) && parsed?.pathname === '/r/test/submit/' && parsed.searchParams.get('title') === 'E2E title & more?' && parsed.searchParams.get('text') === 'Line one\nLine two',
    args)

  // Chrome records Reddit's ?created=t3_<id> redirect in History: the app picks it up.
  writeHistory('t3_e2eabc', 'test')
  const detected = await until(async () => (await win.evaluate(() => window.jsd.reddit.list())).find((p) => p.thingId === 't3_e2eabc' && p.status !== 'draft_open'), 30000)
  record('E13', 'Post ID detected from Chrome History (a hint only, then verified with Reddit)', !!detected, detected && { status: detected.status, note: detected.note })
  const verifyAttempt = await until(async () => (await win.evaluate(() => window.jsd.reddit.list())).find((p) => p.thingId === 't3_e2eabc' && p.checks > 0), 90000)
  record('E14', 'Status is not "live" without Reddit confirming it (signed out here)', !!verifyAttempt && verifyAttempt.status !== 'live', verifyAttempt && { status: verifyAttempt.status, note: verifyAttempt.note })

  // Posting limit: Reddit posts are 10 minutes apart, so a second draft is refused for now.
  await win.fill('[data-reddit-title]', 'E2E second draft')
  const limited = await until(async () => {
    const b = win.locator('[data-compose-copy-open="reddit"]')
    const t = await win.textContent('[data-post-limit="reddit"]')
    return (await b.isDisabled()) && /Next Reddit post at/.test(t) ? t : null
  }, 20000)
  const refused = await win.evaluate(() => window.jsd.reddit.openDraft({ subreddit: 'test', title: 'Over the limit', text: '', flair: '' }))
  record('E14a', 'Posting limit: a second Reddit post within 10 minutes is refused, in the UI and in the main process', /Next Reddit post at/.test(limited || '') && !refused.ok && refused.code === 'WRITE_LIMIT', { limited, refused: refused.error })
  // Move the first draft 11 minutes back, so the next one is allowed.
  {
    const Database = require('better-sqlite3')
    const d = new Database(path.join(userData, 'data', 'app.db'))
    d.pragma('busy_timeout = 5000')
    d.prepare("UPDATE created_posts SET opened_at = opened_at - 660000, created_at = created_at - 660000 WHERE platform = 'reddit'").run()
    d.close()
  }
  await until(async () => !(await win.locator('[data-compose-copy-open="reddit"]').isDisabled()), 25000)

  // Second draft: no History hit; "I've posted" then the paste-a-link fallback.
  await win.evaluate(() => window.jsd.reddit.openDraft({ subreddit: 'test', title: 'E2E second draft', text: '', flair: '' }))
  const second = await until(async () => (await win.evaluate(() => window.jsd.reddit.list())).find((p) => p.title === 'E2E second draft' && p.status === 'draft_open'), 15000)
  await win.click('[data-reddit-posted]')
  const unconfirmed = await until(async () => (await win.evaluate(() => window.jsd.reddit.list())).find((p) => p.title === 'E2E second draft' && p.status === 'unconfirmed'), 120000, 1000)
  record('E15', '"I\'ve posted" without a post found ends as Not confirmed, never as Live', !!second && !!unconfirmed, unconfirmed && unconfirmed.note)
  const bad = unconfirmed ? await win.evaluate((id) => window.jsd.reddit.submitUrl(id, 'https://example.com/nope'), unconfirmed.id) : null
  const good = unconfirmed ? await win.evaluate((id) => window.jsd.reddit.submitUrl(id, 'https://www.reddit.com/r/test/comments/e2exyz/e2e_second_draft/'), unconfirmed.id) : null
  const withId = await win.evaluate(() => window.jsd.reddit.list()).then((l) => l.find((p) => p.title === 'E2E second draft'))
  record('E16', 'Pasted link: non-Reddit links rejected, a post link gives its ID', !!bad && !bad.ok && !!good && withId?.thingId === 't3_e2exyz', { bad: bad && bad.error, thingId: withId?.thingId })

  await win.click('[data-nav="activity"]')
  const rows = await win.$$eval('[data-job]', (els) => els.map((e) => e.getAttribute('data-job')))
  record('E17', 'Activity lists the jobs that ran (no comment or publish jobs: the app never posts)', rows.includes('discover') && !rows.includes('comment') && !rows.includes('publish'), rows.slice(0, 8))

  // Appearance: System / Light / Dark, applied app-wide and saved.
  await win.click('[data-nav="settings"]')
  const looks = async () => win.evaluate(() => ({ dark: matchMedia('(prefers-color-scheme: dark)').matches, bg: getComputedStyle(document.body).backgroundColor }))
  await win.click('[data-theme-option="dark"]')
  const dark = await until(async () => { const l = await looks(); return l.dark ? l : null }, 5000, 200)
  await win.click('[data-theme-option="light"]')
  const light = await until(async () => { const l = await looks(); return l.dark ? null : l }, 5000, 200)
  await win.click('[data-theme-cycle]') // light -> dark
  const cycled = await until(async () => (await win.evaluate(() => window.jsd.system.getTheme())) === 'dark', 5000, 200)
  await sleep(500)
  // Saved in the app's database (settings table); read-only while the app runs.
  const Database = require('better-sqlite3')
  const store = new Database(path.join(userData, 'data', 'app.db'), { readonly: true, fileMustExist: true })
  const saved = JSON.parse(store.prepare("SELECT value FROM settings WHERE key = 'theme'").get()?.value ?? 'null')
  store.close()
  record('E18', 'Light and dark mode switch the whole UI and are saved', !!dark && !!light && dark.bg !== light.bg && !!cycled && saved === 'dark', { dark: dark?.bg, light: light?.bg, saved })
} finally {
  await app.close().catch(() => {})
  loginPage.close()
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
fs.writeFileSync(path.join(root, 'test', 'e2e-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`\nPASS ${results.filter((r) => r.verdict === 'PASS').length} · FAIL ${failed} · INFO ${results.filter((r) => r.verdict === 'INFO').length}`)
process.exit(failed ? 1 : 0)
