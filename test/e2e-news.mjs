// News for a project (T05), in the real app: a local server stands in for
// Google News RSS (JSD_NEWS_BASE, development only), the AI is in test mode
// (JSD_AI_FAKE=1). Topics suggested on the first visit and edited; Refresh:
// stories merged across topics, leave-out words, old stories, a topic that
// fails; the ranked list and "Less relevant"; Draft a post into Compose
// (LinkedIn and Reddit); Dismiss; a refresh within 30 minutes reuses the
// last fetch; Google News unreachable.
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const Database = require('better-sqlite3')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-news-'))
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
const withDb = (fn) => { const d = new Database(path.join(userData, 'data', 'app.db')); d.pragma('busy_timeout = 5000'); try { return fn(d) } finally { d.close() } }

// ---- the stand-in for Google News ----
const H = 3_600_000
const date = (hoursAgo) => new Date(Date.now() - hoursAgo * H).toUTCString()
const item = (title, outlet, hoursAgo, related = 0) => `<item><title>${title} - ${outlet}</title><link>https://news.google.com/rss/articles/${encodeURIComponent(title).slice(0, 40)}</link><pubDate>${date(hoursAgo)}</pubDate><description>&lt;ol&gt;${'&lt;li&gt;x&lt;/li&gt;'.repeat(related)}&lt;/ol&gt;</description><source url="https://example.com">${outlet}</source></item>`
const SUPPORT = 'Small support teams turn to AI agents for customer service'
const FEEDS = {
  'customer support AI': [item(SUPPORT, 'TechCrunch', 5, 3), item('Fintech firm is hiring 200 customer support staff', 'Reuters', 8), item('Customer support software market report', 'Old News', 20 * 24)],
  'Zendesk': [item('Zendesk adds AI agents to its help desk', 'The Verge', 10, 2), item(SUPPORT, 'Wired', 6, 5)],
  'AI agents': [item('AI agents now place bets in sports leagues', 'ESPN', 3)],
  'SaaS startups': [],
}
const served = []
const server = http.createServer((req, res) => {
  const q = new URL(req.url, 'http://x').searchParams.get('q') || ''
  served.push(q)
  const topic = (/^"([^"]+)"/.exec(q) || [])[1] || ''
  if (topic === 'broken topic' || topic === 'down') { res.writeHead(500); res.end(); return }
  res.writeHead(200, { 'content-type': 'application/rss+xml; charset=utf-8' })
  res.end(`<?xml version="1.0"?><rss version="2.0"><channel>${(FEEDS[topic] || []).join('')}</channel></rss>`)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const env = { ...process.env, JSD_USER_DATA: userData, JSD_AI_FAKE: '1', JSD_NEWS_BASE: base, JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [root], env, colorScheme: null })
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (url) => { globalThis.opened.push(url) } })
  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.uncheck('[data-setup-form] [data-remember]')
  await win.fill('[data-setup-form] [data-name]', 'Ada Admin')
  await win.fill('[data-setup-form] [data-email]', 'ada@example.com')
  await win.fill('[data-setup-form] [data-password]', 'admin pass 123!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'admin pass 123!')
  await win.click('[data-setup-form] [data-submit]')
  await win.waitForSelector('[data-nav="news"]', { timeout: 15000 })
  const project = await win.evaluate(() => window.jsd.projects.create({
    name: 'Helpdesk Copilot', description: 'Drafts replies for small support teams.', context: 'For support teams of 2 to 50 people.', brandRules: '', matchingMode: 'high_recall',
    requiredKeywordGroups: [['helpdesk']], excludeKeywords: ['hiring'], autoGenerate: false,
    platforms: { reddit: { platform: 'reddit', enabled: true, searchQueries: ['helpdesk'], requiredKeywordGroups: [], excludeKeywords: [], filters: {} } },
  }))
  await win.evaluate((id) => window.jsd.projects.setCurrent(id), project.value.id)

  // ---- first visit: five topics suggested (not before News is opened: screens stay mounted) ----
  await win.click('[data-nav="inbox"]')
  await sleep(1500)
  const beforeVisit = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind = 'news_topics'").get().n)
  await win.click('[data-nav="news"]')
  const topics = await until(async () => { const t = await win.$$eval('[data-news-topic]', (els) => els.map((e) => e.getAttribute('data-news-topic'))); return t.length ? t : null }, 15000)
  const suggestCalls = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind = 'news_topics'").get().n)
  record('W1', 'First visit: five news topics suggested by AI (one request, only once News is opened), cleaned (no quotes or duplicates)',
    beforeVisit === 0 && JSON.stringify(topics) === JSON.stringify(['customer support AI', 'Zendesk', 'AI agents', 'SaaS startups', 'help desk software']) && suggestCalls === 1 && served.length === 0, { topics, beforeVisit, suggestCalls })

  // ---- edit the topics ----
  await win.click('[data-news-topic-remove="help desk software"]')
  await win.waitForSelector('[data-news-topic="help desk software"]', { state: 'detached', timeout: 5000 })
  await win.fill('[data-news-topic-input]', 'broken topic')
  await win.click('[data-news-topic-add]')
  await win.waitForSelector('[data-news-topic="broken topic"]', { timeout: 5000 })
  const saved = withDb((d) => JSON.parse(d.prepare('SELECT news_topics FROM projects WHERE id = ?').get(project.value.id).news_topics))
  record('W2', 'Topics edited (one removed, one added) and saved with the project', saved.join('|') === 'customer support AI|Zendesk|AI agents|SaaS startups|broken topic', saved)

  // ---- refresh ----
  await win.click('[data-news-refresh]')
  const message = await win.textContent('[data-news-message]', { timeout: 30000 }).catch(() => '')
  const queries = [...served]
  const titles = await win.$$eval('[data-news-list] [data-news-title]', (els) => els.map((e) => e.textContent.trim()))
  const listText = await win.textContent('[data-news-list]').catch(() => '')
  const stored = withDb((d) => d.prepare('SELECT title, coverage, relevance FROM news_items ORDER BY title').all())
  const exactOnce = ['customer support AI', 'Zendesk', 'AI agents', 'SaaS startups'].every((t) => queries.filter((q) => q.startsWith(`"${t}"`)).length === 1)
  record('W3', 'Refresh: topics searched one at a time for 7 days without leave-out words; a topic with nothing as a phrase searched again word by word and named as having no news; a failing topic tried twice and named; hiring and 20-day-old stories left out; the same story once, with its most outlets',
    queries.length === 7 && queries.every((q) => / -hiring when:7d$/.test(q)) && exactOnce
    && queries.includes('SaaS startups -hiring when:7d') && queries.filter((q) => q.startsWith('"broken topic"')).length === 2
    && /Google News did not answer for broken topic/.test(message) && /No news this week for SaaS startups/.test(message)
    && !stored.some((s) => /hiring|market report/i.test(s.title)) && stored.filter((s) => s.title === SUPPORT).length === 1 && stored.find((s) => s.title === SUPPORT)?.coverage === 5,
    { queries, message, stored })
  record('W4', 'Ranked list: relevant stories first with why it matters and a post angle; the rest under "Less relevant"; one AI ranking request',
    titles.length === 2 && titles.some((t) => t.startsWith(SUPPORT)) && /Why it matters/.test(listText) && /Post angle/.test(listText) && /covered by 5 outlets/.test(listText)
    && !titles.some((t) => /sports/.test(t)) && withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_usage WHERE kind = 'news_rank'").get().n) === 1,
    { titles })
  await win.click('[data-news-less-toggle]')
  const less = await win.textContent('[data-news-less]').catch(() => '')
  record('W5', '"Less relevant" opens with the low-scoring story', /sports leagues/.test(less) && /15\/100/.test(less), less.slice(0, 80))

  // ---- draft a post (LinkedIn) into Compose ----
  const support = win.locator('[data-news-list] [data-news-item]', { has: win.locator(`text=${SUPPORT}`) })
  await support.locator('[data-news-draft]').click()
  const composeText = await until(async () => { const v = await win.inputValue('[data-compose-text="linkedin"]'); return /Test news draft/.test(v) ? v : null }, 15000)
  const from = await win.textContent('[data-compose-from-news]:visible').catch(() => '')
  const notes = await win.locator('[data-ai-draft-notes]:visible').textContent().catch(() => '')
  const draftedStatus = withDb((d) => d.prepare('SELECT status FROM news_items WHERE title = ?').get(SUPPORT).status)
  record('W6', 'Draft a post (LinkedIn): Compose opens with the draft about the story (no Google News link), "From the news", and the news listed to check',
    !!composeText && composeText.includes(SUPPORT) && !/news\.google\.com/.test(composeText) && from.includes(SUPPORT) && /The news:/.test(notes) && draftedStatus === 'drafted',
    { composeText: composeText?.slice(0, 120), from: from.slice(0, 80), notes: notes.slice(0, 80) })
  await win.click('[data-compose-copy-open="linkedin"]')
  const opened = await until(async () => { const u = await app.evaluate(() => globalThis.opened.at(-1)); return u === 'https://www.linkedin.com/feed/?shareActive=true' ? u : null }, 5000)
  record('W7', 'Then published as usual: Copy & open (nothing posted by the app)', !!opened && withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'publish'").get().n) === 0, opened)

  // ---- a Reddit draft from the other story; dismiss ----
  await win.click('[data-nav="news"]')
  const zendesk = win.locator('[data-news-list] [data-news-item]', { has: win.locator('text=Zendesk adds AI agents') })
  await zendesk.locator('[data-news-platform]').selectOption('reddit')
  await zendesk.locator('[data-news-draft]').click()
  const redditTitle = await until(async () => { const t = await win.inputValue('[data-reddit-title]'); return /Test title about: Zendesk/.test(t) ? t : null }, 15000)
  record('W8', 'Draft a post (Reddit): Compose switches to Reddit with a title and text about the story', !!redditTitle, redditTitle)
  await win.click('[data-nav="news"]')
  await win.locator('[data-news-list] [data-news-item]', { has: win.locator('text=Zendesk adds AI agents') }).locator('[data-news-dismiss]').click()
  const gone = await until(async () => (await win.locator('[data-news-item]', { has: win.locator('text=Zendesk adds AI agents') }).count()) === 0, 5000)
  record('W9', 'Dismiss removes the story (kept as dismissed, so it does not come back)', !!gone && withDb((d) => d.prepare("SELECT status FROM news_items WHERE title LIKE 'Zendesk%'").get().status) === 'dismissed')

  // ---- a refresh within 30 minutes reuses the last fetch ----
  const before = served.length
  await win.click('[data-news-refresh]')
  const again = await until(async () => { const t = await win.textContent('[data-news-message]'); return /less than 30 minutes ago/.test(t) ? t : null }, 15000)
  record('W10', 'Refreshing again within 30 minutes fetches nothing new', !!again && served.length === before, { again, fetched: served.length - before })

  // ---- Google News unreachable (another project, its only topic fails) ----
  const other = await win.evaluate(() => window.jsd.projects.create({ name: 'Other', description: '', context: '', brandRules: '', matchingMode: 'high_recall', requiredKeywordGroups: [], excludeKeywords: [], autoGenerate: false, platforms: { x: { platform: 'x', enabled: true, searchQueries: ['x'], requiredKeywordGroups: [], excludeKeywords: [], filters: {} } } }))
  await win.evaluate((id) => window.jsd.news.setTopics(id, ['down']), other.value.id)
  const down = await win.evaluate((id) => window.jsd.news.refresh(id), other.value.id)
  record('W11', 'Google News unreachable: a clear message, nothing stored', !down.ok && /could not be reached/.test(down.error) && withDb((d) => d.prepare('SELECT COUNT(*) AS n FROM news_items WHERE project_id = ?').get(other.value.id).n) === 0, down.error)

  // ---- Suggest again gives other topics, not the same five ----
  const otherCurrent = await win.evaluate((id) => window.jsd.news.setTopics(id, ['customer support AI', 'Zendesk']), project.value.id)
  await win.evaluate((id) => window.jsd.projects.setCurrent(id), project.value.id)
  await win.click('[data-nav="inbox"]'); await win.click('[data-nav="news"]')
  await win.waitForSelector('[data-news-topic="Zendesk"]', { timeout: 10000 })
  await win.click('[data-news-suggest]')
  const fresh = await until(async () => { const t = await win.$$eval('[data-news-topic]', (els) => els.map((e) => e.getAttribute('data-news-topic'))); return t.includes('Freshdesk') ? t : null }, 15000)
  record('W12', 'Suggest again: the AI is told the current topics and five other topics replace them (a repeat is dropped)',
    otherCurrent.ok && JSON.stringify(fresh) === JSON.stringify(['customer service trends', 'Freshdesk', 'small business software', 'contact center AI', 'CX automation']), fresh)
} catch (e) {
  record('W0', 'Test run', false, String(e?.stack || e).slice(0, 800))
} finally {
  await app.close().catch(() => {})
  server.close()
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
fs.writeFileSync(path.join(root, 'test', 'e2e-news-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
