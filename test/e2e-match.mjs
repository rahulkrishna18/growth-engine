// T02 in the real app: every found post scored against the product (25 per
// AI request), Discovery showing strong matches first with low matches one
// click away, and "Find new posts" adding posts from the AI's web search
// (only links the search returned). Test mode (JSD_AI_FAKE=1): canned
// answers, no AI service or web search is called, nothing costs.
// Throwaway data folder; no social accounts, nothing posted.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const Database = require('better-sqlite3')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-match-'))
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

const env = { ...process.env, JSD_USER_DATA: userData, JSD_AI_FAKE: '1', JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [root], env, colorScheme: null })
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }) })
  await app.evaluate(({ shell }) => { shell.openExternal = async () => {} })

  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.uncheck('[data-setup-form] [data-remember]')
  await win.fill('[data-setup-form] [data-name]', 'Ada Admin')
  await win.fill('[data-setup-form] [data-email]', 'ada@example.com')
  await win.fill('[data-setup-form] [data-password]', 'admin pass 123!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'admin pass 123!')
  await win.click('[data-setup-form] [data-submit]')
  await win.waitForSelector('[data-user-name]', { timeout: 15000 })

  // ---- a project: web search is on unless switched off ----
  await win.click('[data-nav="projects"]')
  await win.click('[data-new-project]')
  await win.click('[data-setup-mode] [data-option="manual"]')
  await win.fill('[data-field="name"]', 'Helpdesk Copilot')
  await win.fill('[data-field="description"]', 'Drafts first replies for support teams.')
  await win.fill('[data-field="queries-reddit-1"]', 'helpdesk backlog')
  const hiddenBoxes = await win.locator('[data-field="webSearch"], [data-field="autoGenerate"]').count()
  const keywordUi = await win.locator('[data-keywords-help], [data-matching-help], [data-field="group-1"], [data-field="exclude"]').count()
  await win.click('[data-save-project]')
  await win.waitForSelector('[data-project-name]', { timeout: 10000 })
  const saved = (await win.evaluate(() => window.jsd.projects.list()))[0]
  record('M1', 'Project editor (D12): no "search the web with AI" or "suggest replies automatically"; both saved off', hiddenBoxes === 0 && saved?.webSearch === false && saved?.autoGenerate === false, { hiddenBoxes, webSearch: saved?.webSearch })
  // The web search itself is still tested below: switched on through the API.
  const project = (await win.evaluate(async (p) => window.jsd.projects.update(p.id, { ...p, webSearch: true }), saved)).value
  record('M1a', 'Project editor: keywords are hidden; every project uses AI match',
    project?.matchingMode === 'ai' && keywordUi === 0, { matchingMode: project?.matchingMode, keywordUi })

  // ---- 30 found posts, none scored: 20 about support, 5 about customer service careers, 5 not ----
  // The newest is marked [skip once]: the test AI leaves it out of its first answer.
  const owner = withDb((d) => d.prepare('SELECT id FROM users').get().id)
  const now = Date.now()
  withDb((d) => {
    const ins = d.prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, author_headline, community, posted_at, posted_at_approx, relative_time,
      first_seen_at, fetched_at, keyword_matches, content_hash, status, created_at, updated_at)
      VALUES (?, ?, ?, 'reddit', ?, ?, ?, ?, 'u/someone', '', 'startups', ?, 0, '', ?, ?, '[]', ?, 'new', ?, ?)`)
    for (let i = 0; i < 30; i++) {
      const kind = i < 20 ? 'support' : i < 25 ? 'career' : 'hiking'
      const title = { support: `Support backlog question ${i}`, career: `Customer service career ${i}`, hiking: `Weekend hiking trip ${i}` }[kind]
      const body = { support: `Our ticket backlog keeps growing. What helpdesk do small teams use?${i === 0 ? ' [skip once]' : ''}`, career: 'Is customer service a good first job?', hiking: 'Looking for trail ideas near the coast.' }[kind]
      ins.run(randomUUID(), owner, project.id, `t3_m${i}`, `https://www.reddit.com/r/startups/comments/m${i}/`, title, body, now - i * 60_000, now - i * 1000, now - i * 1000, `hash-m${i}`, now, now)
    }
  })
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-sort]', 'posted')
  await win.selectOption('[data-inbox-sort]', 'fetched')
  const notice = await until(async () => { const t = await win.textContent('[data-match-unscored]'); return /30 posts are not scored/.test(t) ? t : null }, 10000)
  const lowUnscored = await win.textContent('[data-low-hidden]').catch(() => '')
  const listed = await win.locator('[data-inbox-list] > *').count()
  const defaultMatch = await win.inputValue('[data-inbox-match]')
  await win.selectOption('[data-inbox-match]', 'unscored')
  const unscoredShown = await until(async () => { const t = await win.textContent('[data-page-info]').catch(() => ''); return /of 30/.test(t) ? t : null }, 10000)
  await win.selectOption('[data-inbox-match]', 'strong')
  record('M2', 'Discovery: Strong match by default; posts not scored yet are under "Not scored yet" (not with the strong ones), with a "Score" button',
    !!notice && defaultMatch === 'strong' && listed === 0 && /Not shown: 30 not scored yet\./.test(lowUnscored) && !!unscoredShown, { defaultMatch, listed, lowUnscored, unscoredShown })

  // ---- score them: 30 posts, two AI requests (25 + 5, the left-out post sent again with them) ----
  await win.click('[data-match-score]')
  const scored = await until(async () => withDb((d) => d.prepare('SELECT COUNT(*) AS n FROM discovered_posts WHERE match_score IS NOT NULL').get().n === 30), 20000)
  const calls = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind = 'match_score' AND ok = 1").get().n)
  record('M3', 'Score: 30 posts scored in the same run, 25 per AI request (25 + 5 at once), and the post the AI left out sent again (3 requests)', !!scored && calls === 3, { calls })

  // ---- default view: strong matches only; moderate and weak one click away ----
  const strongShown = await until(async () => { const t = await win.textContent('[data-page-info]'); return /of 20/.test(t) ? t : null }, 10000)
  const lowLine = await win.textContent('[data-low-hidden]').catch(() => '')
  const firstCard = win.locator('[data-inbox-list] > *').first()
  const badge = await firstCard.locator('[data-match-score]').textContent().catch(() => '')
  const why = await firstCard.locator('[data-match-why]').textContent().catch(() => '')
  const noticeGone = (await win.locator('[data-match-unscored]').count()) === 0
  record('M4', 'Discovery: strong matches by default, with the score and why; "Not shown: 5 moderate, 5 weak"',
    !!strongShown && /Not shown: 5 moderate, 5 weak\./.test(lowLine) && /Strong match · 86/.test(badge) && /Why it matches: .*support backlog/.test(why) && noticeGone, { strongShown, lowLine, badge, why })
  await win.click('[data-show-moderate]')
  const modShown = await until(async () => { const t = await win.textContent('[data-page-info]'); return /of 5/.test(t) ? t : null }, 10000)
  const modBadge = await win.locator('[data-inbox-list] > *').first().locator('[data-match-score]').textContent().catch(() => '')
  await win.selectOption('[data-inbox-match]', 'weak')
  const weakShown = await until(async () => { const t = await win.textContent('[data-page-info]'); return /of 5/.test(t) ? t : null }, 10000)
  const weakBadge = await win.locator('[data-inbox-list] > *').first().locator('[data-match-score]').textContent().catch(() => '')
  const options = await win.locator('[data-inbox-match] option').allTextContents()
  record('M5', 'Three levels: Show moderate (5, "Moderate match · 55"), Weak (5, "Weak match · 18"); the filter counts each level',
    !!modShown && /Moderate match · 55/.test(modBadge) && !!weakShown && /Weak match · 18/.test(weakBadge) && options.includes('Moderate match (5)') && options.includes('Weak match (5)') && options.includes('Strong match (20)')
    && options.includes('Not scored yet (0)') && !options.some((o) => /Strong and not scored/.test(o)), { modBadge, weakBadge, options })
  await win.selectOption('[data-inbox-match]', 'strong')

  // ---- no cap per run: 210 more posts are all scored in one run (9 requests, 3 at a time) ----
  withDb((d) => {
    const ins = d.prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, author_headline, community, posted_at, posted_at_approx, relative_time,
      first_seen_at, fetched_at, keyword_matches, content_hash, status, created_at, updated_at)
      VALUES (?, ?, ?, 'reddit', ?, ?, ?, 'Looking for trail ideas near the coast.', 'u/someone', '', 'hiking', ?, 0, '', ?, ?, '[]', ?, 'new', ?, ?)`)
    for (let i = 0; i < 210; i++) ins.run(randomUUID(), owner, project.id, `t3_bulk${i}`, `https://www.reddit.com/r/hiking/comments/bulk${i}/`, `Trail ${i}`, now - i * 1000, now, now, `hash-bulk${i}`, now, now)
  })
  await win.selectOption('[data-inbox-sort]', 'posted')
  await win.selectOption('[data-inbox-sort]', 'fetched')
  const bulkNotice = await until(async () => { const t = await win.textContent('[data-match-score]'); return /Score 210/.test(t) ? t : null }, 10000)
  const callsBefore = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind = 'match_score'").get().n)
  await win.click('[data-match-score]')
  const allScored = await until(async () => withDb((d) => d.prepare('SELECT COUNT(*) AS n FROM discovered_posts WHERE match_score IS NULL').get().n === 0), 30000)
  const bulkCalls = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind = 'match_score'").get().n) - callsBefore
  const noticeLeft = await until(async () => (await win.locator('[data-match-unscored]').count()) === 0, 10000)
  record('M5a', 'No cap per run: "Score 210" scores all 210 posts in one run (9 requests of up to 25); nothing is left unscored', !!bulkNotice && !!allScored && bulkCalls === 9 && !!noticeLeft, { bulkNotice, bulkCalls })

  // ---- Reddit only: no web search (Reddit blocks Anthropic's search) ----
  const webCalls = () => withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind = 'web_find'").get().n)
  await win.click('[data-discover]')
  await win.waitForSelector('[data-discovery-results]', { timeout: 120000 })
  await sleep(500)
  record('M6', 'Reddit-only project: Find new posts searches Reddit itself, no web search', webCalls() === 0 && (await win.locator('[data-web-result]').count()) === 0, { webCalls: webCalls() })

  // ---- LinkedIn and X on: the AI's web search adds posts ----
  const withAll = { ...project, platforms: { ...project.platforms,
    linkedin: { ...project.platforms.linkedin, enabled: true, searchQueries: ['support backlog'] },
    x: { ...project.platforms.x, enabled: true, searchQueries: ['helpdesk backlog'] } } }
  await win.evaluate(async (p) => window.jsd.projects.update(p.id, p), withAll)
  await win.click('[data-nav="projects"]')
  await win.click('[data-nav="inbox"]')
  await win.click('[data-discover]')
  const web = await win.waitForSelector('[data-web-result]', { timeout: 120000 }).then((e) => e.textContent()).catch(() => '')
  const webRows = withDb((d) => d.prepare("SELECT platform, url, source FROM discovered_posts WHERE source = 'web' ORDER BY platform").all())
  const activity = withDb((d) => d.prepare("SELECT detail FROM activity_log WHERE action = 'web_find'").get())
  record('M7', 'Find new posts: web search on LinkedIn and X with the searches the AI chose shown; only links from the search, single posts on those platforms (not Reddit, profiles or invented links)',
    /2 new of 2 found on the web/.test(web) && /Searched: “support team backlog growing” \(6\), “helpdesk for small team” \(0\)/.test(web)
    && webRows.map((r) => r.platform).join() === 'linkedin,x'
    && /2 web searches, 2 posts kept, 2 new; left out: 1 link not from the search, 3 not posts; searched: "support team backlog growing" \(6 results\), "helpdesk for small team" \(0 results\)/.test(activity?.detail || ''),
    { web, webRows, activity: activity?.detail })

  const webScored = await until(async () => withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM discovered_posts WHERE source = 'web' AND match_score = 86").get().n === 2), 20000)
  const webCard = await until(async () => {
    const card = win.locator('[data-inbox-list] > *', { hasText: 'Support backlog at 300 tickets again' })
    return (await card.count()) ? card.textContent() : null
  }, 10000)
  record('M8', 'New posts are scored in the background after Find new posts; a web post says where it came from', !!webScored && /by AI web search/.test(webCard || ''), { webScored })

  // ---- switched off: no web search ----
  const before = webCalls()
  await win.evaluate(async (p) => window.jsd.projects.update(p.id, { ...p, webSearch: false }), withAll)
  await win.click('[data-discover]')
  await win.waitForSelector('[data-discovery-results]', { timeout: 120000 })
  await sleep(500)
  record('M9', 'Web search switched off in the project: Find new posts searches the platforms only', before === 1 && webCalls() === 1 && (await win.locator('[data-web-result]').count()) === 0, { before, after: webCalls() })

} finally {
  await app.close().catch(() => {})
  fs.rmSync(userData, { recursive: true, force: true })
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
