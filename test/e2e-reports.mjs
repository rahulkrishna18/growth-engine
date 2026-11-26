// Phases 6 and 7 in the real app: the dashboard, reports (filters, members,
// CSV and PDF files), the inbox's AI filters, AI drafts recorded with Reddit
// posts, and recovery when the window's page crashes. Throwaway data folder;
// actions are written straight into the database (posting needs signed-in
// platforms); save dialogs are answered by the test. AI in test mode.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const Database = require('better-sqlite3')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-rep-'))
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-rep-files-'))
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
// n days from now, at h:00 local time (h in the past for today).
const now = new Date()
const D = (n, h) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + n, h).getTime()
const todayHour = Math.max(0, now.getHours() - 1)
const ymd = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` }

const env = { ...process.env, JSD_USER_DATA: userData, JSD_AI_FAKE: '1', JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [root], env, colorScheme: null })
// The next save dialog answers with this file (or cancels when null).
const answerSave = (file) => app.evaluate(({ dialog }, file) => {
  dialog.showSaveDialog = async () => (file ? { canceled: false, filePath: file } : { canceled: true, filePath: '' })
}, file)
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }) })
  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.uncheck('[data-setup-form] [data-remember]')
  await win.fill('[data-setup-form] [data-name]', 'Ada Admin')
  await win.fill('[data-setup-form] [data-email]', 'ada@example.com')
  await win.fill('[data-setup-form] [data-password]', 'admin pass 123!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'admin pass 123!')
  await win.click('[data-setup-form] [data-submit]')
  await win.waitForSelector('[data-user-name]', { timeout: 15000 })
  const firstScreen = await win.locator('[data-dashboard]').isVisible({ timeout: 10000 }).catch(() => false) || await win.waitForSelector('[data-dashboard]', { timeout: 10000 }).then(() => true).catch(() => false)
  const max = await win.evaluate(() => window.jsd.users.create({ name: 'Max Member', email: 'max@example.com', password: 'member pass 1!', role: 'member' }))
  const pa = await win.evaluate(() => window.jsd.projects.create({ name: 'Helpdesk Copilot', description: 'd', context: '', brandRules: '', matchingMode: 'strict', requiredKeywordGroups: [], excludeKeywords: [], autoGenerate: false, platforms: { reddit: { platform: 'reddit', enabled: true, searchQueries: ['helpdesk'], requiredKeywordGroups: [], excludeKeywords: [], filters: {} } } }))
  const ada = withDb((d) => d.prepare("SELECT id FROM users WHERE email = 'ada@example.com'").get().id)
  const PA = pa.value.id

  // ---- what happened: the same shape as the unit tests, relative to today ----
  withDb((d) => {
    d.prepare("INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES ('pm', ?, 'Max Project', 1, 1)").run(max.value.id)
    const post = d.prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, content_hash, first_seen_at, fetched_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`)
    post.run('post1', ada, PA, 'linkedin', 'li:1', 'https://www.linkedin.com/feed/update/urn:li:activity:1', '', 'Our backlog keeps growing.', 'Asha', 'h1', D(-3, 10), D(-3, 10))
    post.run('post2', max.value.id, 'pm', 'reddit', 't3_2', 'https://www.reddit.com/r/sysadmin/comments/2', 'Helpdesk for five?', 'Small team.', 'u/quiet', 'h2', D(-1, 9), D(-1, 9))
    post.run('post3', ada, PA, 'x', 'x:3', 'https://x.com/a/status/3', '', 'Old post', 'Dev', 'h3', D(-20, 9), D(-20, 9))
    const s = d.prepare(`INSERT INTO ai_suggestions (id, kind, post_id, project_id, user_id, platform, model, summary, why_post, fit_strength, relevance_score, comment, why_comment, promotion_type, post_title, post_body, created_at)
      VALUES (?, ?, ?, ?, ?, ?, 'test', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    s.run('s1', 'analysis', 'post1', PA, ada, 'linkedin', 'Sum1', 'Why1 the backlog post fits', 'strong', 80, 'Draft1', 'WC1', 'non_promotional', null, null, D(-2, 10))
    s.run('s2', 'analysis', 'post2', 'pm', max.value.id, 'reddit', 'Sum2', 'Why2', 'moderate', 60, 'Draft2', 'WC2', 'subtle_promotion', null, null, D(-1, 10))
    s.run('s3', 'post_draft', null, PA, ada, 'linkedin', null, null, null, null, null, 'Why the draft', 'non_promotional', '', 'AI LinkedIn post', D(0, todayHour) - 60_000)
    const c = d.prepare(`INSERT INTO comments (id, user_id, project_id, post_id, platform, post_url, text, status, job_id, error_message, created_at, posted_at, suggestion_id, edited)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    c.run('c1', ada, PA, 'post1', 'linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:1', 'Final 1, with "quotes"\nand a second line', 'posted', 'jc1', null, D(0, todayHour), D(0, todayHour), 's1', 1)
    c.run('c2', max.value.id, 'pm', 'post2', 'reddit', 'https://www.reddit.com/r/sysadmin/comments/2', 'Draft2', 'posted', 'jc2', null, D(-1, 12), D(-1, 12), 's2', 0)
    c.run('c3', ada, PA, 'post3', 'x', 'https://x.com/a/status/3', '=HYPERLINK("http://example.com")', 'failed', 'jc3', 'Not signed in to X.', D(-5, 9), null, null, null)
    const cp = d.prepare(`INSERT INTO created_posts (id, platform, status, subreddit, title, body, url, removed_by, created_at, updated_at, user_id, project_id, ai_suggestion_id)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    cp.run('cp1', 'linkedin', 'published', null, '', 'AI LinkedIn post', 'https://www.linkedin.com/feed/update/urn:li:activity:9', null, D(0, todayHour), D(0, todayHour), ada, PA, 's3')
    cp.run('cp3', 'reddit', 'live', 'test', 'T', 'B', 'https://www.reddit.com/r/test/comments/cp3', null, D(-1, 9), D(-1, 9), max.value.id, 'pm', null)
    cp.run('cp4', 'reddit', 'removed', 'test', 'Removed one', 'Body', 'https://www.reddit.com/r/test/comments/cp4', 'reddit', D(-3, 9), D(-3, 9), max.value.id, 'pm', null)
    const j = d.prepare('INSERT INTO jobs (id, kind, platform, label, args, status, created_at, finished_at, error_message, user_id, project_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    j.run('j2', 'editPost', 'linkedin', 'Edit', JSON.stringify({ url: 'https://www.linkedin.com/feed/update/urn:li:activity:9', newText: 'Edited text' }), 'succeeded', D(0, todayHour), D(0, todayHour), null, ada, PA)
    j.run('j3', 'publish', 'x', 'Publish', JSON.stringify({ text: 'tried' }), 'failed', D(-6, 9), D(-6, 9), 'Rate limited', ada, PA)
    d.prepare("UPDATE discovered_posts SET match_score = 82, match_why = 'Why1 the backlog post fits' WHERE id = 'post1'").run()
  })
  // Last 7 days, everyone: c1 c2 c3, cp1 cp3 cp4, j2 j3 = 8 actions; comments 2, posts 2.
  // The dashboard shows the sidebar's project. Helpdesk Copilot: c1 c3, cp1, j2 j3 = 5 actions; comments 1, posts 1.

  // ---- dashboard ----
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  await win.selectOption('[data-project-switcher]', PA)
  await win.click('[data-nav="dashboard"]')
  const tiles = await until(async () => { const v = await win.locator('[data-dashboard-tiles] [data-tile-value]').allTextContents(); return v[0] === '1' ? v : null }, 10000)
  const recent = await win.locator('[data-recent] [data-action]').count()
  await win.locator('[data-recent] [data-action-toggle]').first().click()
  const detail = await win.locator('[data-recent] [data-action-detail]').first().textContent().catch(() => '')
  const ownFilter = await win.locator('[data-dashboard-project]').count()
  record('R1', "Dashboard is the first screen and follows the sidebar's project (no filter of its own): 7-day counts, recent actions with their details", firstScreen && !!tiles && tiles[1] === '1' && recent === 5 && ownFilter === 0 && /Strong match · 82/.test(detail) && /Why it matches: Why1 the backlog post fits/.test(detail) && !/Why this post/.test(detail) && /Draft1/.test(detail), { tiles, recent, ownFilter })
  // A long text (one very long word, long lines) wraps inside the detail and never widens the page (Rahul, 20 Nov).
  const fits = await win.evaluate(() => {
    const d = document.querySelector('[data-recent] [data-action-detail]')
    const box = d && [...d.querySelectorAll('.selectable')].pop()
    if (!d || !box) return null
    box.textContent = 'x'.repeat(600) + '\n' + 'A long line of the post text that goes on and on. '.repeat(40)
    return { detail: d.scrollWidth <= d.clientWidth + 1, page: document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1 }
  })
  record('R1a', 'Action details: long texts wrap inside their column; no sideways scrolling', !!fits && fits.detail && fits.page, fits)
  const chartBars = await win.locator('[data-day-chart] rect.fill-indigo-500').count()
  const waiting = await win.textContent('[data-waiting]')
  record('R2', 'Dashboard: daily chart and posts waiting in Discovery for the sidebar project only (not Max Project)', chartBars >= 1 && waiting === '2', { chartBars, waiting })

  // ---- reports ----
  await win.click('[data-nav="reports"]')
  const rows = (n) => until(async () => { const c = await win.locator('[data-report-rows] [data-action]').count(); return c === n ? c : null }, 10000)
  const weekRows = await rows(8)
  const reportTiles = await win.locator('[data-report-tiles] [data-tile-value]').allTextContents()
  const platformRow = await win.locator('[data-group-table="platform"] [data-group="linkedin"]').textContent()
  record('R3', 'Reports, last 7 days: every action listed, counts by platform', !!weekRows && reportTiles[0] === '2' && reportTiles[1] === '2' && /^LinkedIn\s*1\s*1\s*1/.test(platformRow.trim()), { reportTiles, platformRow })

  await win.selectOption('[data-report-preset]', 'today')
  const todayRows = await rows(3)
  await win.fill('[data-report-from]', ymd(D(-3, 9)))
  await win.fill('[data-report-to]', ymd(D(-3, 9)))
  const day3 = await rows(1)
  const day3Text = await win.locator('[data-report-rows]').textContent()
  record('R4', 'Today, then one chosen day: actions by the day they happened', !!todayRows && !!day3 && /Removed by Reddit/.test(day3Text), { todayRows, day3 })

  await win.selectOption('[data-report-preset]', '7d')
  await rows(8)
  await win.selectOption('[data-report-person]', { label: 'Max Member' })
  const maxRows = await rows(3)
  await win.selectOption('[data-report-person]', '')
  await rows(8)
  await win.click('[data-report] [data-option="problems"]')
  const problems = await rows(3)
  await win.click('[data-report] [data-option="all"]')
  record('R5', 'Person filter (administrator) and the "Problems" list', !!maxRows && !!problems, { maxRows, problems })

  // ---- files ----
  const csvFile = path.join(out, 'report.csv')
  await answerSave(csvFile)
  await win.click('[data-export="csv"]')
  const savedCsv = await win.textContent('[data-report-saved]', { timeout: 15000 }).catch(() => '')
  const csv = fs.existsSync(csvFile) ? fs.readFileSync(csvFile, 'utf8') : ''
  const csvRows = csv.split('\r\n').filter((l) => /^\d{4}-\d\d-\d\d \d\d:\d\d,/.test(l)).length
  const logged = withDb((d) => d.prepare("SELECT detail FROM activity_log WHERE action = 'report_exported'").all())
  record('R6', 'CSV: saved where chosen, BOM, every action, formulas made text, logged', /Saved 8 actions/.test(savedCsv) && csv.startsWith('\uFEFFDate and time,') && csvRows === 8
    && csv.includes(`"'=HYPERLINK(""http://example.com"")"`) && csv.includes('"Final 1, with ""quotes""\nand a second line"') && logged.length === 1, { csvRows, logged: logged[0]?.detail })

  const pdfFile = path.join(out, 'report.pdf')
  await answerSave(pdfFile)
  await win.click('[data-export="pdf"]')
  const savedPdf = await until(async () => /report\.pdf/.test(await win.textContent('[data-report-saved]')) ? true : null, 30000)
  const pdf = fs.existsSync(pdfFile) ? fs.readFileSync(pdfFile) : Buffer.alloc(0)
  const windows = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)
  record('R7', 'PDF: printed by the app, saved where chosen; the hidden print window is gone', !!savedPdf && pdf.subarray(0, 5).toString() === '%PDF-' && pdf.length > 5000 && windows === 1, { bytes: pdf.length, windows })

  await answerSave(null)
  await win.click('[data-export="csv"]')
  await sleep(800)
  const errorShown = await win.locator('[data-report-error]').count()
  const exports = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM activity_log WHERE action = 'report_exported'").get().n)
  record('R8', 'Closing the save dialog saves nothing and shows no error', errorShown === 0 && exports === 2, { exports })

  // ---- inbox: AI filters and best fit ----
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  await win.selectOption('[data-inbox-ai]', 'drafted')
  const drafted = await until(async () => /1–1 of 1/.test(await win.textContent('[data-page-info]')) ? await win.locator('[data-post]').first().getAttribute('data-post') : null, 10000)
  await win.selectOption('[data-inbox-ai]', 'not_drafted')
  const notDrafted = await until(async () => /1–1 of 1/.test(await win.textContent('[data-page-info]')) ? await win.locator('[data-post]').first().getAttribute('data-post') : null, 10000)
  await win.selectOption('[data-inbox-ai]', 'any')
  await win.selectOption('[data-inbox-sort]', 'fit')
  const bestFirst = await until(async () => /of 2/.test(await win.textContent('[data-page-info]')) ? await win.locator('[data-post]').first().getAttribute('data-post') : null, 10000)
  record('R9', 'Inbox: with or without an AI draft; best fit first', drafted === 'post1' && notDrafted === 'post3' && bestFirst === 'post1', { drafted, notDrafted, bestFirst })

  // ---- an AI draft opened as a Reddit post is recorded with it; someone else's is not ----
  const draft = await win.evaluate((projectId) => window.jsd.ai.draftPost({ projectId, platform: 'reddit', brief: 'Support backlogs', promotion: 'none', length: 'short' }), PA)
  const opened = await win.evaluate(([d, projectId]) => window.jsd.reddit.openDraft({ subreddit: 'test_sub', title: d.title, text: d.body, flair: '', projectId, aiSuggestionId: d.id }), [draft.value, PA])
  const linked = withDb((d) => d.prepare('SELECT ai_suggestion_id FROM created_posts WHERE id = ?').get(opened.value?.id)?.ai_suggestion_id)
  await win.evaluate((id) => window.jsd.reddit.cancel(id), opened.value?.id)
  await sleep(500)
  const forged = await win.evaluate(() => window.jsd.reddit.openDraft({ subreddit: 'test_sub', title: 'Mine', text: 'x', flair: '', aiSuggestionId: 's2' }))
  const forgedLink = withDb((d) => d.prepare('SELECT ai_suggestion_id FROM created_posts WHERE id = ?').get(forged.value?.id)?.ai_suggestion_id)
  await win.evaluate((id) => window.jsd.reddit.cancel(id), forged.value?.id)
  record('R10', 'Reddit post from an AI draft keeps the draft; another person\'s draft id is ignored', opened.ok && linked === draft.value.id && forged.ok && forgedLink === null, { linked: !!linked, forgedLink })

  // ---- a member: own numbers only ----
  await win.click('[data-sign-out]')
  await win.waitForSelector('[data-signin-form]', { timeout: 10000 })
  await win.fill('[data-signin-form] [data-email]', 'max@example.com')
  await win.fill('[data-signin-form] [data-password]', 'member pass 1!')
  await win.click('[data-signin-form] [data-submit]')
  await win.waitForSelector('[data-user-name]', { timeout: 10000 })
  const memberTiles = await until(async () => { const v = await win.locator('[data-dashboard-tiles] [data-tile-value]').allTextContents(); return v.length && v[0] === '1' ? v : null }, 10000)
  await win.click('[data-nav="reports"]')
  await win.selectOption('[data-report-preset]', '7d')
  const memberRows = await rows(3)
  const personSelect = await win.locator('[data-report-person]').count()
  const refused = await win.evaluate((projectId) => window.jsd.reports.get({ from: Date.now() - 86_400_000, to: Date.now(), projectId }), PA)
  record('R11', 'Member: dashboard and report show only their own actions; another person\'s project is refused', !!memberTiles && !!memberRows && personSelect === 0 && !refused.ok && /not yours/.test(refused.error), { memberTiles, refused: refused.error })

  // ---- the window's page crashes: it is loaded again, still signed in ----
  await app.evaluate(({ BrowserWindow }) => { BrowserWindow.getAllWindows().find((w) => w.isVisible()).webContents.forcefullyCrashRenderer() })
  const logFile = path.join(userData, 'logs', 'app.log')
  const reloaded = await until(async () => /\[window\] reloading the page/.test(fs.readFileSync(logFile, 'utf8')), 15000)
  const back = await until(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((w) => w.isVisible()).webContents.executeJavaScript('document.querySelector("[data-user-name]")?.textContent || ""')), 20000)
  record('R12', 'Page crash: logged, loaded again, still signed in', !!reloaded && back === 'Max Member', { back })
} finally {
  await app.close().catch(() => {})
  fs.rmSync(out, { recursive: true, force: true })
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
fs.writeFileSync(path.join(root, 'test', 'e2e-reports-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
