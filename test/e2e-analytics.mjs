// End-to-end test of the Analytics screen in the built app, with a throwaway
// data folder. Tracked posts, comments and their readings are written straight
// into the database (collection itself is covered by the unit tests and checked
// by hand with real accounts); no social account is connected, so the day's
// check reports the platforms as not connected and nothing is opened.
// JSD_SHOTS=<folder> also saves screenshots (light and dark).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const Database = require('better-sqlite3')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-analytics-'))
const shots = process.env.JSD_SHOTS || ''
const results = []
const record = (id, name, pass, detail) => {
  results.push({ id, name, verdict: pass ? 'PASS' : 'FAIL', detail })
  console.log(`${pass ? '✔' : '✘'} ${id} ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(fn, timeout, every = 300) {
  for (const end = Date.now() + timeout; Date.now() < end; await sleep(every)) { const v = await fn().catch(() => null); if (v) return v }
  return null
}
const dbFile = path.join(userData, 'data', 'app.db')
const withDb = (fn) => { const d = new Database(dbFile); d.pragma('busy_timeout = 5000'); try { return fn(d) } finally { d.close() } }
const H = 3_600_000
const pad = (n) => String(n).padStart(2, '0')
const dayOf = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

const env = { ...process.env, JSD_USER_DATA: userData, JSD_AI_FAKE: '1', JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [root], env, colorScheme: null })
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await win.setViewportSize({ width: 1280, height: 900 }).catch(() => {})
  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.uncheck('[data-setup-form] [data-remember]')
  await win.fill('[data-setup-form] [data-name]', 'Ada Admin')
  await win.fill('[data-setup-form] [data-email]', 'ada@example.com')
  await win.fill('[data-setup-form] [data-password]', 'admin pass 123!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'admin pass 123!')
  await win.click('[data-setup-form] [data-submit]')
  await win.waitForSelector('[data-user-name]', { timeout: 15000 })

  // ---- today: a LinkedIn post, a Reddit comment, an older LinkedIn comment
  // without its ID; yesterday: an X post and a comment LinkedIn hides ----
  const now = Date.now()
  const startToday = new Date(new Date(now).setHours(0, 0, 0, 0)).getTime()
  const today = (k) => startToday + Math.floor(((now - startToday) * k) / 4)   // earlier today, never in the future
  const yesterday = (h) => startToday - 24 * H + h * H
  withDb((d) => {
    const ada = d.prepare('SELECT id FROM users').get().id
    d.prepare('INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)').run('p1', ada, 'Helpdesk Copilot', now, now)
    // A small LinkedIn limit, so the screen has to warn that not everything fits today.
    d.prepare("INSERT INTO settings (key, value, updated_at) VALUES ('analytics', ?, ?)").run(JSON.stringify({ enabled: false, linkedinPerDay: 3, xPerDay: 60, redditPerDay: 50 }), now)
    const post = d.prepare('INSERT INTO created_posts (id, platform, status, body, url, external_ref, user_id, project_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    post.run('li1', 'linkedin', 'published', 'How we cut our support backlog in half', 'https://www.linkedin.com/feed/update/urn:li:activity:111/', null, ada, 'p1', today(1), now)
    post.run('x1', 'x', 'published', 'Three ways small teams triage support', 'https://x.com/me/status/222', null, ada, 'p1', yesterday(10), now)
    const comment = d.prepare('INSERT INTO comments (id, user_id, project_id, platform, post_url, text, status, created_at, posted_at, external_id, comment_url, id_source, id_note) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    comment.run('rc1', ada, 'p1', 'reddit', 'https://www.reddit.com/r/sysadmin/comments/abc/', 'We split triage from answering.', 'posted', today(2), today(2), 't1_c1', 'https://www.reddit.com/r/sysadmin/comments/abc/t/c1/', 'captured', null)
    comment.run('lc2', ada, 'p1', 'linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:444/', 'An older comment without its ID.', 'posted', today(3), today(3), null, null, null, null)
    comment.run('lc1', ada, 'p1', 'linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:333/', 'A hidden one.', 'posted', yesterday(12), yesterday(12), null, null, 'untrackable', 'LinkedIn hides this comment on the post')
    const t = d.prepare(`INSERT INTO engagement_targets (id, kind, ref_id, platform, user_id, project_id, external_id, page_url, published_at, state, note, next_check_at, checks, likes, replies, shares, views, extra, metrics_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'p1', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    t.run('tli', 'post', 'li1', 'linkedin', ada, 'urn:li:activity:111', 'https://www.linkedin.com/feed/update/urn:li:activity:111/', today(1), 'active', null, null, 3, 42, 6, 2, 1204, JSON.stringify({ reactionTypes: { LIKE: 40, EMPATHY: 2 }, membersReached: 830, saves: 3 }), now - 2 * H, now, now)
    t.run('trc', 'comment', 'rc1', 'reddit', ada, 't1_c1', 'https://www.reddit.com/r/sysadmin/comments/abc/', today(2), 'active', null, null, 2, 7, 2, null, null, '{}', now - 3 * H, now, now)
    t.run('tlc2', 'comment', 'lc2', 'linkedin', ada, '', 'https://www.linkedin.com/feed/update/urn:li:activity:444/', today(3), 'active', null, null, 0, null, null, null, null, '{}', null, now, now)
    t.run('tx', 'post', 'x1', 'x', ada, 'x:222', 'https://x.com/me/status/222', yesterday(10), 'active', null, null, 2, 15, 4, 3, 2900, JSON.stringify({ quotes: 1, bookmarks: 5 }), now - 2 * H, now, now)
    t.run('tlc', 'comment', 'lc1', 'linkedin', ada, '', 'https://www.linkedin.com/feed/update/urn:li:activity:333/', yesterday(12), 'untrackable', 'LinkedIn hides this comment on the post', null, 0, null, null, null, null, '{}', null, now, now)
    const s = d.prepare('INSERT INTO engagement_snapshots (target_id, captured_at, likes, replies, shares, views, extra, source) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    s.run('tli', today(1) + 60_000, 4, 0, 0, 90, '{}', 'post_analytics'); s.run('tli', now - 3 * H, 25, 3, 1, 700, '{}', 'post_analytics'); s.run('tli', now - 2 * H, 42, 6, 2, 1204, '{}', 'post_analytics')
    s.run('trc', now - 3 * H, 7, 2, null, null, '{}', 'api')
    s.run('tx', now - 2 * H, 15, 4, 3, 2900, '{}', 'page_data')
  })

  await win.click('[data-nav="analytics"]')
  await win.waitForSelector('[data-analytics-tiles]', { timeout: 15000 })
  const day = await win.inputValue('[data-analytics-day]')
  const tiles = await win.locator('[data-analytics-tiles] [data-tile-value]').allTextContents()
  record('N1', 'Opens on today: the posts and comments published today, with their latest numbers', day === dayOf(now) && tiles.join('|') === '2|49|8|2|1,204', { day, tiles })

  // Opening the day reads nothing; Check does (no account is connected here, so nothing is opened).
  await sleep(1500)
  const idle = await win.locator('[data-analytics-check]').getAttribute('data-state')
  const jobsBefore = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind IN ('engagement', 'findComment')").get().n)
  const budget = await until(async () => {
    const t = await win.locator('[data-analytics-budget]').textContent()
    return /left today/.test(t) ? Object.fromEntries(await Promise.all(['linkedin', 'reddit', 'x'].map(async (p) => [p, (await win.locator(`[data-analytics-check-platform="${p}"]`).textContent()).replace(/^\S+?(LinkedIn|Reddit|X)/, '')]))) : null
  }, 8000)
  // Counted per post or comment (20 Nov): 2 LinkedIn items fit in a limit of 3, however many pages they take.
  record('N2a', 'Before Check: per platform, how many posts and comments to check and what is left today (one each, not per page)',
    /2 posts and comments to check/.test(budget?.linkedin) && !/uses/.test(budget.linkedin) && /3 of 3 posts left today/.test(budget.linkedin) && !/wait until tomorrow/.test(budget.linkedin)
    && /1 post or comment to check/.test(budget.reddit) && /50 of 50 posts left today/.test(budget.reddit)
    && /nothing published on \w+day, /.test(budget.x) && /60 of 60 posts left today/.test(budget.x), budget)
  await win.click('[data-analytics-check-run]')
  const check = await until(async () => {
    const li = await win.locator('[data-analytics-check-platform="linkedin"]').getAttribute('data-status')
    const rd = await win.locator('[data-analytics-check-platform="reddit"]').getAttribute('data-status')
    return li !== 'idle' && rd !== 'idle' ? { li, rd, x: await win.locator('[data-analytics-check-platform="x"]').getAttribute('data-status') } : null
  }, 10000)
  record('N2', 'Opening the day reads nothing; clicking Check checks it, per platform (here: not connected; X has nothing that day)', idle === 'idle' && jobsBefore === 0 && check?.li === 'not_connected' && check.rd === 'not_connected' && check.x === 'nothing', { idle, jobsBefore, ...check })

  const rows = await win.locator('[data-analytics-items] [data-analytics-item]').count()
  const redditRow = await win.locator('[data-analytics-item="trc"]').textContent()
  record('N3', "Today's list: unavailable numbers show N/A, not 0; an item not read yet shows …", rows === 3 && /N\/A/.test(redditRow) && /…/.test(await win.locator('[data-analytics-item="tlc2"]').textContent()), { rows, redditRow: redditRow.slice(-30) })

  await win.click('[data-analytics-prev]')
  const yday = await until(async () => { const v = await win.inputValue('[data-analytics-day]'); const n = await win.locator('[data-analytics-items] [data-analytics-item]').count(); return v === dayOf(startToday - 12 * H) && n === 2 ? v : null }, 8000)
  const yTiles = await win.locator('[data-analytics-tiles] [data-tile-value]').allTextContents()
  const yIdle = await win.locator('[data-analytics-check]').getAttribute('data-state')
  await win.click('[data-analytics-check-run]')
  const yCheck = await until(async () => { const v = await win.locator('[data-analytics-check-platform="x"]').getAttribute('data-status'); return v && v !== 'idle' ? v : null }, 8000)
  const hidden = await win.locator('[data-analytics-item="tlc"]').textContent()
  record('N4', "The day before: yesterday's posts and comments, not checked until Check is clicked; untrackable is marked", !!yday && yTiles.join('|') === '1|15|4|3|2,900' && yIdle === 'idle' && yCheck === 'not_connected' && /Untrackable/.test(hidden), { yday, yTiles, yIdle, yCheck })

  await win.fill('[data-analytics-day]', dayOf(startToday - 5 * 24 * H))
  const empty = await until(async () => { const t = await win.locator('main').textContent(); return /Nothing published on/.test(t) ? t.match(/Nothing published on [^.]*\./)[0] : null }, 8000)
  await win.click('[data-analytics-check-run]')
  const nothing = await until(async () => /Nothing to check/.test(await win.locator('[data-analytics-check]').textContent()), 5000)
  record('N5', 'A day with nothing published says so; Check finds nothing to check', !!empty && !!nothing, empty)

  await win.click('[data-analytics-today]')
  await until(async () => (await win.inputValue('[data-analytics-day]')) === dayOf(now), 5000)
  await win.waitForSelector('[data-analytics-item="tli"]', { timeout: 8000 })
  await win.click('[data-analytics-item="tli"]')
  await win.waitForSelector('[data-analytics-detail]', { timeout: 5000 })
  const detail = await win.locator('[data-analytics-detail]').textContent()
  await win.click('[data-analytics-detail] summary')
  const readings = await win.locator('[data-analytics-readings] tbody tr').count()
  const lines = await win.locator('[data-analytics-detail] svg[aria-label="Engagement over time"] polyline').count()
  await win.click('[data-analytics-refresh]')
  const refused = await until(async () => /Connect LinkedIn/.test(await win.locator('[data-analytics-detail]').textContent()), 10000)
  record('N6', 'One item: extras, trend lines, every reading; Refresh now refused while not connected', /830 members reached/.test(detail) && readings === 3 && lines === 3 && !!refused, { readings, lines })

  if (shots) {
    fs.mkdirSync(shots, { recursive: true })
    for (const theme of ['light', 'dark']) {
      await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t }, theme)
      await sleep(400)
      await win.evaluate(() => document.querySelector('main').scrollTo(0, 0))
      await win.screenshot({ path: path.join(shots, `analytics-${theme}-top.png`) })
      await win.evaluate(() => document.querySelector('[data-analytics-items]').scrollIntoView({ block: 'start' }))
      await win.screenshot({ path: path.join(shots, `analytics-${theme}-items.png`) })
    }
    await app.evaluate(({ nativeTheme }) => { nativeTheme.themeSource = 'system' })
  }

  await win.click('[data-analytics-platform="reddit"]')
  const onlyReddit = await until(async () => (await win.locator('[data-analytics-items] [data-analytics-item]').count()) === 1, 5000)
  const rTiles = await win.locator('[data-analytics-tiles] [data-tile-value]').allTextContents()
  record('N7', 'Platform filter on the day: only Reddit, totals follow (no reposts or views: N/A)', !!onlyReddit && rTiles.join('|') === '1|7|2|N/A|N/A', rTiles)

  // Last 7 days (Rahul 18 Nov): today and yesterday together; no date picker; Check all reads the 7 days (19 Nov).
  await win.click('[data-analytics-platform="reddit"]')
  await win.click('[data-option="week"]')
  const weekTiles = await until(async () => { const t = await win.locator('[data-analytics-tiles] [data-tile-value]').allTextContents(); return t[0] === '3' ? t : null }, 5000)
  const picker = await win.locator('[data-analytics-day]').count()
  const weekSub = await win.locator('[data-analytics-tiles]').textContent()
  const weekHelp = await win.textContent('[data-analytics-check]')
  record('N9', 'Last 7 days: everything published in the last 7 days (today + yesterday here), never compared with "the day before"; no date picker; Check all covers the 7 days',
    (weekTiles || []).join('|') === '3|64|12|5|4,104' && picker === 0 && !/the day before/.test(weekSub) && /published in the last 7 days/.test(weekHelp), { weekTiles, picker, weekSub, weekHelp })
  // Check all over the 7 days, then X only.
  await win.click('[data-analytics-check-run]')
  const weekRun = await until(async () => { const st = await win.evaluate(() => window.jsd.analytics.checkState()); return st && /^week:/.test(st.day) && st.platform === null ? st : null }, 5000)
  await until(async () => (await win.getAttribute('[data-analytics-check]', 'data-state')) === 'finished', 120000, 500)
  const xButton = await win.isEnabled('[data-analytics-check-one="x"]')
  await win.click('[data-analytics-check-one="x"]')
  const xRun = await until(async () => { const st = await win.evaluate(() => window.jsd.analytics.checkState()); return st && st.platform === 'x' ? st : null }, 5000)
  const others = xRun ? xRun.platforms.linkedin.total + xRun.platforms.reddit.total : -1
  const panel = await until(async () => { const t = await win.textContent('[data-analytics-check]'); return /X only/.test(t) ? t : null }, 5000)
  record('N10', 'Check all reads the whole 7 days; a platform\'s Check reads only that platform',
    !!weekRun && xButton && !!xRun && xRun.platforms.x.total > 0 && others === 0 && /X only/.test(panel) && (await win.locator('[data-analytics-select]').count()) === 0, { weekDay: weekRun?.day, x: xRun?.platforms.x.total, others, xButton, panel })
  await until(async () => (await win.getAttribute('[data-analytics-check]', 'data-state')) === 'finished', 120000, 500)
  await win.click('[data-option="day"]')

  // The list of posts and comments comes a page at a time (Rahul, 20 Nov).
  await win.click('[data-option="week"]')
  await win.waitForSelector('[data-analytics-pagination]', { timeout: 5000 })
  const allRows = await win.locator('[data-analytics-items] [data-analytics-item]').count()
  const info20 = await win.textContent('[data-analytics-page-info]')
  await win.selectOption('[data-analytics-page-size]', '10')
  const info10 = await win.textContent('[data-analytics-page-info]')
  const nextOff = await win.isDisabled('[data-analytics-next-page]')
  record('N11', 'Posts and comments list has pagination: range shown, page size, Previous / Next',
    info20 === `1–${allRows} of ${allRows}` && info10 === `1–${Math.min(10, allRows)} of ${allRows}` && nextOff === (allRows <= 10) && await win.isDisabled('[data-analytics-prev-page]'), { allRows, info20, info10, nextOff })
  // Last 30 days (Rahul, 20 Nov): Check all also refreshes older posts and comments.
  await win.click('[data-option="month"]:visible')
  const monthHelp = await until(async () => { const t = await win.textContent('[data-analytics-check]'); return /in the last 30 days/.test(t) ? t : null }, 5000)
  await win.click('[data-analytics-check-run]')
  const monthRun = await until(async () => { const st = await win.evaluate(() => window.jsd.analytics.checkState()); return st && /^month:/.test(st.day) ? st : null }, 5000)
  const span = monthRun ? Math.round((monthRun.to - monthRun.from) / 86400000) : 0
  record('N12', 'Last 30 days: Check all covers the 30 days up to today', !!monthHelp && !!monthRun && span >= 30 && span <= 31, { day: monthRun?.day, span })
  await until(async () => (await win.getAttribute('[data-analytics-check]', 'data-state')) === 'finished', 120000, 500)
  await win.click('[data-option="day"]')

  // Settings has no Analytics section; the Analytics screen in the sidebar is unchanged.
  await win.click('[data-nav="settings"]')
  await win.waitForSelector('[data-ai-settings]', { timeout: 5000 })
  const section = await win.locator('[data-analytics-settings]').count()
  const sidebar = await win.locator('[data-nav="analytics"]').count()
  record('N8', 'Settings: no Analytics section; the Analytics menu stays in the sidebar', section === 0 && sidebar === 1, { section, sidebar })
} catch (e) {
  record('N0', 'Test run', false, String(e?.stack || e).slice(0, 800))
} finally {
  await app.close().catch(() => {})
  fs.writeFileSync(path.join(root, 'test', 'e2e-analytics-results.json'), JSON.stringify(results, null, 2))
  const failed = results.filter((r) => r.verdict === 'FAIL').length
  console.log(`\n${results.length - failed} passed, ${failed} failed`)
  process.exit(failed ? 1 : 0)
}
