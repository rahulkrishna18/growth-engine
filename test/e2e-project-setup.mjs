// AI project setup from a website, in the real app: a small product site
// served on 127.0.0.1 (one page rendered by JavaScript), the editor's two
// modes, the pages read and skipped, the review step, saving, refused
// addresses, a site that cannot be read, and Manual setup unchanged.
// Test mode (JSD_AI_FAKE=1): canned answers, no AI service is called.
// JSD_SITE_ALLOW_LOCAL=1 lets the reader open 127.0.0.1 (never in a packaged app).
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-setup-'))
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

// ---- the product site ----
const page = (title, body) => `<!doctype html><html><head><title>${title}</title><meta name="description" content="Helpdesk for small teams"></head><body>
<nav><a href="/features">Features</a> <a href="/pricing">Pricing</a> <a href="/about">About</a> <a href="/login">Log in</a> <a href="/privacy">Privacy</a> <a href="/blog/hiring-update">Blog</a> <a href="https://example.org/elsewhere">Partner</a></nav>
<main>${body}</main><footer>© Acme Inc. All rights reserved.</footer><img src="/logo.png"></body></html>`
const SITE = {
  '/': page('Acme Helpdesk | Support for small teams', '<h1>Acme Helpdesk</h1><p>Acme Helpdesk gives small support teams one shared inbox for email and chat, with suggested answers drawn from their own help articles, so every agent answers the same question the same way.</p>'),
  '/features': page('Loading…', '<div id="app"></div><script>setTimeout(() => { document.title = "Features (rendered)"; document.getElementById("app").innerHTML = "<h2>Features</h2><p>Shared inbox, suggested answers, team notes and response time reports for teams of two to fifty agents.</p>" }, 300)</script>'),
  '/pricing': page('Pricing', '<h2>Pricing</h2><p>Plans for small teams, billed monthly per agent.</p>'),
  '/about': page('About Acme', '<h2>About</h2><p>Acme builds tools for support teams that are small and busy.</p>'),
  '/privacy': page('Privacy', '<p>Privacy policy.</p>'),
  '/login': page('Log in', '<p>Log in.</p>'),
}
const served = []
const server = http.createServer((req, res) => {
  const p = new URL(req.url, 'http://x').pathname.replace(/\/+$/, '') || '/'
  served.push(p)
  if (p === '/blocked') { res.writeHead(403, { 'content-type': 'text/html' }); res.end('<p>Access denied</p>'); return }
  const html = SITE[p]
  if (!html) { res.writeHead(404, { 'content-type': 'text/html' }); res.end('<p>Not found</p>'); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(html)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const base = `http://127.0.0.1:${server.address().port}`

const env = { ...process.env, JSD_USER_DATA: userData, JSD_AI_FAKE: '1', JSD_SITE_ALLOW_LOCAL: '1', JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [root], env, colorScheme: null })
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

  // ---- the two modes ----
  await win.click('[data-nav="projects"]')
  await win.click('[data-new-project]')
  const websiteFirst = await win.locator('[data-setup-url]').isVisible()
  const formHidden = (await win.locator('[data-field="name"]').count()) === 0 && (await win.locator('[data-save-project]').count()) === 0
  const order = await win.$$eval('[data-setup-mode] [data-option]', (els) => els.map((e) => e.getAttribute('data-option')))
  await win.click('[data-setup-mode] [data-option="manual"]')
  const manualForm = await win.locator('[data-field="name"]').isVisible()
  await win.click('[data-setup-mode] [data-option="website"]')
  record('S1', 'New project: AI from website first and chosen, the form hidden until set up; Manual setup shows the form',
    websiteFirst && formHidden && manualForm && order.join() === 'website,documents,manual', { websiteFirst, formHidden, manualForm, order })

  // ---- refused addresses ----
  const refused = {}
  for (const u of ['ftp://example.com', 'http://10.0.0.1', 'http://localhost.local']) {
    await win.fill('[data-setup-url]', u)
    await win.click('[data-setup-run]')
    refused[u] = await win.textContent('[data-setup-error]', { timeout: 10000 }).catch(() => '')
  }
  record('S2', 'Non-web and local-network addresses are refused before anything is read', Object.values(refused).every((t) => /http or https|not a public website/.test(t)) && served.length === 0, refused)

  // ---- a site that blocks the visit ----
  await win.fill('[data-setup-url]', `${base}/blocked`)
  await win.click('[data-setup-run]')
  const blocked = await win.textContent('[data-setup-error]', { timeout: 30000 }).catch(() => '')
  record('S3', 'A site that answers with an error: a clear message pointing to manual setup', /error 403/.test(blocked) && /manual setup/.test(blocked), blocked)

  // ---- the real read ----
  served.length = 0
  await win.fill('[data-setup-url]', `${base}/`)
  await win.click('[data-setup-run]')
  const sawProgress = !!await until(async () => /Reading the website|Writing the project setup|Opening/.test(await win.textContent('[data-setup-progress]')), 10000, 100)
  await win.waitForSelector('[data-setup-summary]', { timeout: 90000 })
  const form = await win.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-field]')].map((e) => [e.getAttribute('data-field'), e.type === 'checkbox' ? e.checked : e.value])))
  const contextNote = await win.locator('[data-ai-note]').first().textContent()
  const read = new Set(served)
  record('S4', 'Progress is shown while the site is read', sawProgress)
  record('S5', 'Product pages are read; login, privacy, blog posts, other sites and images are not',
    ['/', '/features', '/pricing', '/about'].every((p) => read.has(p)) && !['/login', '/privacy', '/blog/hiring-update', '/logo.png'].some((p) => read.has(p)), [...read])
  record('S6', 'A page rendered by JavaScript is read as rendered', /Features \(rendered\)/.test(contextNote), contextNote)
  record('S7', 'The editor is filled in: name from the site, context, brand rules, at most 5 phrases per platform; keyword boxes hidden',
    form.name === 'Acme Helpdesk' && /small support teams/.test(form.context) && /Never invent/.test(form.brandRules) && !('group-1' in form) && !('exclude' in form) && [1, 2, 3, 4, 5].map((i) => form[`queries-reddit-${i}`]).join(' / ') === 'helpdesk for a small team / support backlog / shared inbox for support / helpdesk recommendation / support tickets piling up' && !('queries-reddit-6' in form) && form['enabled-reddit'] === true && !('autoGenerate' in form) && !('webSearch' in form), form)
  const summary = await win.textContent('[data-setup-summary]')
  record('S8', 'Review step: where it came from, pages read, what the site did not say, a note per section',
    /127\.0\.0\.1/.test(summary) && /4 pages read/.test(summary) && /no pricing found/.test(summary) && (await win.locator('[data-ai-note]').count()) === 3, summary)
  const nothingSaved = (await win.evaluate(() => window.jsd.projects.list())).length === 0
  record('S9', 'Nothing is saved before the person creates the project', nothingSaved)

  // ---- edit and save ----
  await win.fill('[data-field="name"]', 'Acme Helpdesk (reviewed)')
  const fullCount = await win.textContent('[data-phrase-count]')
  await win.fill('[data-field="queries-reddit-5"]', 'shared inbox recommendation')
  await win.click('[data-save-project]')
  await win.waitForSelector('[data-project-name]', { timeout: 10000 })
  const saved = (await win.evaluate(() => window.jsd.projects.list()))[0]
  record('S10', 'The reviewed, edited setup is saved as the project', saved?.name === 'Acme Helpdesk (reviewed)' && saved.platforms.reddit.searchQueries.length === 5 && saved.platforms.reddit.searchQueries[4] === 'shared inbox recommendation' && fullCount === '5 of 5'
    && saved.platforms.x.enabled && saved.requiredKeywordGroups.length === 2 && saved.matchingMode === 'ai', saved && { name: saved.name, reddit: saved.platforms.reddit.searchQueries, fullCount, matchingMode: saved.matchingMode })
  const usage = await win.evaluate(() => window.jsd.ai.status())
  record('S11', 'One AI request is counted for the setup', usage.usage?.day?.calls === 1 && usage.usage.day.failures === 0, usage.usage?.day)

  // ---- product documents (the file dialog answers with files made here) ----
  const docsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-setup-docs-'))
  const docFile = (name, text) => { const p = path.join(docsDir, name); fs.writeFileSync(p, text); return p }
  const brochure = docFile('Brochure.txt', 'Acme Docs Edition\nA shared inbox for small support teams, with suggested answers.')
  const sheet = docFile('Sheet.md', '# Pricing\nBilled monthly per agent.')
  const deck = docFile('Deck.pptx', 'slides')
  const pickNext = (files) => app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }) }, files)
  await win.click('[data-new-project]')
  await win.click('[data-setup-mode] [data-option="documents"]')
  const docsOnly = (await win.locator('[data-setup-url]').count()) === 0
  await pickNext([brochure, deck])
  await win.click('[data-setup-add-docs]')
  await win.waitForSelector('[data-setup-doc="Deck.pptx"] [data-setup-doc-error]', { timeout: 10000 })
  const deckError = await win.textContent('[data-setup-doc="Deck.pptx"] [data-setup-doc-error]')
  const blockedRun = await win.locator('[data-setup-run]').isDisabled()
  await win.click('[data-setup-doc="Deck.pptx"] [data-setup-doc-remove]')
  await pickNext([sheet])
  await win.click('[data-setup-add-docs]')
  await win.waitForSelector('[data-setup-doc="Sheet.md"]', { timeout: 10000 })
  const runLabel = await win.textContent('[data-setup-run]')
  record('S17', 'AI from documents: no website box; documents added from the file dialog; an unsupported file is named and must be removed first',
    docsOnly && /Only PDF, DOCX, TXT and MD/.test(deckError) && blockedRun && /Analyse documents/.test(runLabel) && await win.locator('[data-setup-run]').isEnabled(), { docsOnly, deckError, blockedRun, runLabel })
  served.length = 0
  await win.click('[data-setup-run]')
  await win.waitForSelector('[data-setup-summary]', { timeout: 60000 })
  const docSummary = await win.textContent('[data-setup-summary]')
  const docName = await win.inputValue('[data-field="name"]')
  const docNote = await win.locator('[data-ai-note]').first().textContent()
  record('S18', 'Setup from documents only: no website read, the name and notes come from the documents, the summary names them',
    served.length === 0 && docName === 'Acme Docs Edition' && /2 documents: Brochure\.txt \/ Sheet\.md/.test(docNote) && /2 documents \(Brochure\.txt, Sheet\.md\)/.test(docSummary) && /documents did not make clear/.test(docSummary),
    { served, docName, docNote, docSummary })
  // One source or the other: "Read again" returns to the documents, kept; the website step has no documents.
  await win.click('[data-setup-again]')
  const keptDocs = await win.locator('[data-setup-doc]').count()
  await win.click('[data-setup-mode] [data-option="website"]')
  const siteOnly = (await win.locator('[data-setup-add-docs]').count()) === 0 && await win.locator('[data-setup-url]').isVisible()
  const both = await win.evaluate(async (url) => {
    const [doc] = await window.jsd.ai.pickDocuments()
    return window.jsd.ai.setupProject(url, [doc.id])
  }, `${base}/`)
  const stillNone = (await win.evaluate(() => window.jsd.projects.list())).length === 1
  record('S19', 'Website or documents, never both: separate steps, and the main process refuses both together (nothing read, nothing saved)',
    keptDocs === 2 && siteOnly && !both.ok && /not both/.test(both.error) && served.length === 0 && stillNone, { keptDocs, siteOnly, both: both.error, served })
  // A document path the dialog did not give can't be read through the API.
  const sneaky = await win.evaluate(() => window.jsd.ai.setupProject('', ['/etc/hosts']))
  record('S20', 'Only files chosen in the dialog can be read (an ID, never a path)', !sneaky.ok && /no longer available/.test(sneaky.error), sneaky.error)
  await win.click('[data-project-editor] > button')

  // ---- manual setup unchanged ----
  await win.click('[data-new-project]')
  await win.click('[data-setup-mode] [data-option="manual"]')
  // ---- something to search is required ----
  await win.fill('[data-field="name"]', 'By hand')
  await win.click('[data-save-project]')
  const noPhrase = await win.textContent('[data-project-error]', { timeout: 5000 }).catch(() => '')
  await win.click('[data-option="linkedin"]')
  await win.check('[data-field="enabled-linkedin"]')
  await win.click('[data-option="reddit"]')
  await win.fill('[data-field="queries-reddit-1"]', 'helpdesk')
  await win.click('[data-save-project]')
  const emptyOn = await win.textContent('[data-project-error]', { timeout: 5000 }).catch(() => '')
  const apiNone = await win.evaluate(() => window.jsd.projects.create({ name: 'Nothing to search', platforms: {} }))
  const stillOne = (await win.evaluate(() => window.jsd.projects.list())).length === 1
  record('S15', 'A project cannot be saved without a search phrase, or with a platform turned on that has none (editor and main process)',
    /Add at least one search phrase under/.test(noPhrase) && /for LinkedIn, or turn it off/.test(emptyOn) && !apiNone.ok && apiNone.code === 'NO_SEARCH_PHRASES' && stillOne, { noPhrase, emptyOn, api: apiNone.error })
  await win.click('[data-option="linkedin"]')
  await win.uncheck('[data-field="enabled-linkedin"]')
  await win.click('[data-option="reddit"]')
  const tabCounts = await win.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-tab-count]')].map((e) => [e.getAttribute('data-tab-count'), e.textContent])))
  record('S16', 'The first phrase turns a platform on; the tabs show phrase counts or off', JSON.stringify(tabCounts) === JSON.stringify({ linkedin: 'off', reddit: '1', x: 'off' }), tabCounts)
  const boxes = { groups: await win.locator('[data-field^="group-"]').count(), phrases: await win.locator('[data-field^="queries-reddit-"]').count() }
  const oneCount = await win.textContent('[data-phrase-count]')
  await win.fill('[data-field="limit-reddit"]', '50')
  const shownLimit = await win.inputValue('[data-field="limit-reddit"]')
  await win.click('[data-save-project]')
  await until(async () => (await win.locator('[data-project-name]').count()) === 2, 10000)
  const names = (await win.evaluate(() => window.jsd.projects.list())).map((p) => p.name)
  record('S12', 'Manual setup still works as before', names.includes('By hand'), names)
  const byHand = (await win.evaluate(() => window.jsd.projects.list())).find((p) => p.name === 'By hand')
  record('S13', 'Editor: no keyword boxes, five phrase boxes with a count, posts per phrase capped at 20',
    boxes.groups === 0 && boxes.phrases === 5 && oneCount === '1 of 5' && shownLimit === '20' && byHand?.platforms.reddit.filters.limit === 20, { boxes, oneCount, shownLimit, limit: byHand?.platforms.reddit.filters.limit })
  const periods = (await win.evaluate(() => window.jsd.projects.list())).map((p) => ({ name: p.name, linkedin: p.platforms.linkedin.filters.datePosted, reddit: p.platforms.reddit.filters.time, x: p.platforms.x.filters.time }))
  record('S21', 'New projects search the last 7 days on every platform (by hand and from AI setup)',
    periods.length === 2 && periods.every((p) => p.linkedin === 'past-week' && p.reddit === 'week' && p.x === 'week'), periods)
  const api = await win.evaluate(async () => {
    const list = await window.jsd.projects.list()
    const p = list.find((x) => x.name === 'By hand')
    const many = Array.from({ length: 9 }, (_, i) => `phrase ${i + 1}`)
    const r = await window.jsd.projects.update(p.id, { ...p, platforms: { ...p.platforms, x: { ...p.platforms.x, enabled: true, searchQueries: many, filters: { order: 'latest', limit: 99 } } } })
    return r.ok ? { phrases: r.value.platforms.x.searchQueries.length, limit: r.value.platforms.x.filters.limit } : r
  })
  record('S14', 'The main process keeps at most 5 phrases and 20 posts per phrase, whatever is sent', api.phrases === 5 && api.limit === 20, api)

  // ---- Reshuffle search phrases (T19) ----
  const shown = await win.locator('[data-project-name]').allTextContents()
  await win.locator('[data-edit-project]').nth(shown.findIndex((n) => /Acme Helpdesk \(reviewed\)/.test(n))).click()
  await win.waitForSelector('[data-reshuffle]', { timeout: 10000 })
  const redditNow = async () => win.evaluate(() => [1, 2, 3, 4, 5].map((i) => document.querySelector(`[data-field="queries-reddit-${i}"]`).value))
  const before = await redditNow()
  await win.click('[data-reshuffle]')
  await win.waitForSelector('[data-reshuffled]', { timeout: 10000 })
  const after = await redditNow()
  const fresh = after.filter(Boolean)
  record('S22', 'Reshuffle fills the platform with new simple phrases: none of the old ones, none longer than 5 words',
    fresh.length >= 3 && fresh.every((q) => !before.includes(q) && q.split(/\s+/).length <= 5) && !fresh.includes('a far too long search phrase about many things'), { before, after })
  await win.click('[data-reshuffle-undo]')
  const undone = await redditNow()
  record('S23', '"Put the old ones back" restores the phrases from before the reshuffle', JSON.stringify(undone) === JSON.stringify(before), undone)
  const xFresh = await win.evaluate(() => window.jsd.ai.suggestPhrases({ platform: 'x', name: 'Acme Helpdesk', description: 'A helpdesk for small teams.', context: '', current: [] }))
  record('S26', 'Reshuffle for X keeps only phrases of 1 to 3 words (X needs every word in the post)',
    xFresh.ok && xFresh.value.length >= 2 && xFresh.value.every((q) => q.split(/\s+/).length <= 3), xFresh)
  await win.fill('[data-field="description"]', '')
  await win.fill('[data-field="context"]', '')
  const off = await win.locator('[data-reshuffle]').isDisabled()
  const noFacts = await win.evaluate(() => window.jsd.ai.suggestPhrases({ platform: 'x', name: 'A', description: '', context: '', current: [] }))
  record('S24', 'Reshuffle needs a description or context (button off, request refused)', off && !noFacts.ok && /description or context/.test(noFacts.error), { off, noFacts })
  const stored = (await win.evaluate(() => window.jsd.projects.list())).find((p) => /Acme Helpdesk/.test(p.name))
  record('S25', 'Reshuffle saves nothing by itself', JSON.stringify(stored.platforms.reddit.searchQueries) === JSON.stringify(before.filter(Boolean)), stored.platforms.reddit.searchQueries)
} finally {
  await app.close().catch(() => {})
  server.close()
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
fs.writeFileSync(path.join(root, 'test', 'e2e-project-setup-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
