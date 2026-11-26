// Data persistence in the real app: the one-time import of the JSON files used
// before SQLite, and data surviving a restart. Throwaway data folder, no
// accounts, nothing posted.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const { _electron: electron } = require('playwright')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-data-'))
const dataDir = path.join(userData, 'data')
const results = []
const record = (id, name, pass, detail) => {
  results.push({ id, name, verdict: pass ? 'PASS' : 'FAIL', detail })
  console.log(`${pass ? '✔' : '✘'} ${id} ${name}${detail !== undefined ? ` — ${typeof detail === 'string' ? detail : JSON.stringify(detail)}` : ''}`)
}

// Legacy files, shaped like the ones the app wrote before SQLite.
fs.mkdirSync(dataDir, { recursive: true })
const legacyJobs = [
  { id: 'legacy-discover', kind: 'discover', platform: 'linkedin', label: 'Search LinkedIn: support', args: { queries: ['support'] }, status: 'succeeded', background: false, createdAt: Date.now() - 60_000, startedAt: Date.now() - 59_000, finishedAt: Date.now() - 50_000, result: { posts: [], ms: 9000 } },
  { id: 'legacy-comment', kind: 'comment', platform: 'x', label: 'Comment on X: hello', args: { url: 'https://x.com/a/status/1', text: 'hi' }, status: 'succeeded', background: false, createdAt: Date.now() - 40_000, startedAt: Date.now() - 39_000, finishedAt: Date.now() - 30_000, result: { ok: true, verified: true } },
]
fs.writeFileSync(path.join(dataDir, 'jobs.json'), JSON.stringify(legacyJobs))
fs.writeFileSync(path.join(dataDir, 'reddit-posts.json'), JSON.stringify([{ id: 'legacy-reddit', subreddit: 'test', title: 'Legacy post', text: 'Body', flair: '', status: 'live', createdAt: Date.now() - 20_000, openedAt: Date.now() - 20_000, checks: 3, thingId: 't3_legacy', url: 'https://www.reddit.com/r/test/comments/legacy' }]))
fs.writeFileSync(path.join(dataDir, 'accounts.json'), JSON.stringify({ linkedin: { platform: 'linkedin', state: 'disconnected', checkedAt: Date.now() - 10_000, signingIn: false } }))
fs.writeFileSync(path.join(dataDir, 'settings.json'), JSON.stringify({ theme: 'dark' }))

const env = { ...process.env, JSD_USER_DATA: userData, JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh') }
delete env.ELECTRON_RUN_AS_NODE
async function launch() {
  const app = await electron.launch({ args: [root], env, colorScheme: null })
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  return { app, win }
}
const Database = require('better-sqlite3')
const readDb = (sql) => { const d = new Database(path.join(dataDir, 'app.db'), { readonly: true }); try { return d.prepare(sql).all() } finally { d.close() } }

try {
  // ---- first launch: import, then the administrator (kept signed in) ----
  let { app, win } = await launch()
  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.fill('[data-setup-form] [data-name]', 'Data Admin')
  await win.fill('[data-setup-form] [data-email]', 'data-admin@example.com')
  await win.fill('[data-setup-form] [data-password]', 'correct horse 2!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'correct horse 2!')
  await win.click('[data-setup-form] [data-submit]') // "Keep me signed in" is on by default
  await win.waitForSelector('[data-user-name]', { timeout: 15000 })
  const logs1 = (await win.evaluate(() => window.jsd.system.logs())).map((l) => l.text)
  record('D1', 'Database created and migrated on first launch', fs.existsSync(path.join(dataDir, 'app.db')) && logs1.some((t) => /\[database\].*schema 0 → \d+/.test(t)), logs1.find((t) => /\[database\]/.test(t)))
  record('D2', 'Legacy JSON imported (reported in the log)', logs1.some((t) => /Imported from JSON: 2 jobs, 1 Reddit posts, 1 account states, 1 settings/.test(t)), logs1.find((t) => /Imported/.test(t)))
  const jobs1 = await win.evaluate(() => window.jsd.jobs.list())
  record('D3', 'Imported job history appears in Activity', ['legacy-comment', 'legacy-discover'].every((id) => jobs1.some((j) => j.id === id)), jobs1.map((j) => j.id))
  const reddit1 = await win.evaluate(() => window.jsd.reddit.list())
  record('D4', 'Imported Reddit post appears with its status and link', reddit1.some((p) => p.id === 'legacy-reddit' && p.status === 'live' && p.thingId === 't3_legacy'), reddit1.map((p) => `${p.id}:${p.status}`))
  const dark = await win.evaluate(async () => ({ theme: await window.jsd.system.getTheme(), dark: matchMedia('(prefers-color-scheme: dark)').matches }))
  record('D5', 'Imported theme applied', dark.theme === 'dark' && dark.dark, dark)
  const files = fs.readdirSync(dataDir).sort()
  record('D6', 'Legacy files renamed to *.imported.json after the import', ['jobs', 'reddit-posts', 'accounts', 'settings'].every((n) => files.includes(`${n}.imported.json`) && !files.includes(`${n}.json`)), files)

  // Changes made now must survive a restart.
  await win.evaluate(() => window.jsd.system.setTheme('light'))
  const newJob = await win.evaluate(() => window.jsd.jobs.run({ kind: 'discover', platform: 'reddit', args: { queries: [] } }))
  await app.close()

  // ---- second launch: persistence, no second import ----
  ;({ app, win } = await launch())
  const resumed = await win.waitForSelector('[data-user-name]', { timeout: 15000 }).then(() => true).catch(() => false)
  record('D10', '"Keep me signed in": the next launch resumes the session (Keychain), no sign-in screen', resumed, resumed ? await win.textContent('[data-user-name]') : 'sign-in screen shown')
  const owners = readDb("SELECT u.email, COUNT(*) AS n FROM jobs j JOIN users u ON u.id = j.user_id WHERE j.id LIKE 'legacy-%' GROUP BY u.email")
  record('D11', 'Records from before sign-in belong to the first administrator', owners.length === 1 && owners[0].email === 'data-admin@example.com' && owners[0].n === 2, owners)
  const backfilled = readDb("SELECT c.text, c.status, u.email FROM comments c LEFT JOIN users u ON u.id = c.user_id")
  record('D12', 'Earlier comment copied into the comments table (for reports), owned by the administrator', backfilled.length === 1 && backfilled[0].text === 'hi' && backfilled[0].status === 'posted' && backfilled[0].email === 'data-admin@example.com', backfilled)
  const logs2 = (await win.evaluate(() => window.jsd.system.logs())).map((l) => l.text)
  record('D7', 'Second launch: already up to date, nothing imported again', logs2.some((t) => /\[database\].*schema (\d+) → \1(?!.*applied)/.test(t)) && !logs2.some((t) => /Imported from JSON/.test(t)), logs2.find((t) => /\[database\]/.test(t)))
  const jobs2 = await win.evaluate(() => window.jsd.jobs.list())
  record('D8', 'Job history kept across restart (old and new jobs, no duplicates)', jobs2.some((j) => j.id === newJob.jobId && j.status === 'failed') && jobs2.filter((j) => j.id.startsWith('legacy-')).length === 2, { newJob: newJob.error, count: jobs2.length })
  const theme2 = await win.evaluate(() => window.jsd.system.getTheme())
  record('D9', 'Setting changed in the first run kept', theme2 === 'light', theme2)
  await app.close()
} finally {
  // app.close() may already have run
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
fs.writeFileSync(path.join(root, 'test', 'e2e-data-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`\nPASS ${results.length - failed} · FAIL ${failed}`)
process.exit(failed ? 1 : 0)
