// Phases 2 and 3 in the real app: sign-in, people and roles, projects, the
// inbox. Throwaway data folder; no social accounts, nothing posted. Inbox
// posts are written straight into the database (discovery itself needs
// signed-in platforms); native confirmation dialogs are answered "OK".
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
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-up-'))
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

const env = { ...process.env, JSD_USER_DATA: userData, JSD_CHROME_PATH: path.join(root, 'test', 'fixtures', 'fake-chrome.sh') }
delete env.ELECTRON_RUN_AS_NODE
const app = await electron.launch({ args: [root], env, colorScheme: null })
try {
  const win = await app.firstWindow()
  await win.waitForLoadState('domcontentloaded')
  await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1, checkboxChecked: false }) })
  const signIn = async (email, password) => {
    await win.waitForSelector('[data-signin-form]', { timeout: 10000 })
    await win.fill('[data-signin-form] [data-email]', email)
    await win.fill('[data-signin-form] [data-password]', password)
    await win.click('[data-signin-form] [data-submit]')
  }
  const signOut = async () => { await win.click('[data-sign-out]'); await win.waitForSelector('[data-signin-form]', { timeout: 10000 }) }

  // ---- first run and signing in ----
  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.uncheck('[data-setup-form] [data-remember]')
  await win.fill('[data-setup-form] [data-name]', 'Ada Admin')
  await win.fill('[data-setup-form] [data-email]', 'Ada@Example.com')
  await win.fill('[data-setup-form] [data-password]', 'admin pass 123!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'admin pass 123!')
  const pw = '[data-setup-form] [data-password]'
  const hidden = await win.getAttribute(pw, 'type')
  await win.click('[data-setup-form] [data-password] ~ [data-show-password]')
  const shownType = await win.getAttribute(pw, 'type'); const shownValue = await win.inputValue(pw)
  const repeatType = await win.getAttribute('[data-setup-form] [data-password-repeat]', 'type')
  await win.click('[data-setup-form] [data-password] ~ [data-show-password]')
  const hiddenAgain = await win.getAttribute(pw, 'type')
  record('P0', 'Sign-up: the eye button shows the typed password and hides it again (each box on its own)',
    hidden === 'password' && shownType === 'text' && shownValue === 'admin pass 123!' && repeatType === 'password' && hiddenAgain === 'password', { hidden, shownType, repeatType, hiddenAgain })
  await win.click('[data-setup-form] [data-submit]')
  record('P1', 'First run: administrator created and signed in', await win.waitForSelector('[data-user-name]', { timeout: 15000 }).then(() => true).catch(() => false), await win.textContent('[data-user-name]').catch(() => ''))

  await signOut()
  const guarded = await win.evaluate(() => window.jsd.projects.list().then(() => 'allowed', (e) => String(e.message)))
  record('P2', 'Signed out: the app refuses data calls (checked in the main process)', /Sign in first/.test(guarded), guarded)

  await signIn('ada@example.com', 'wrong password')
  await win.click('[data-signin-form] [data-show-password]')
  const signInShown = await win.getAttribute('[data-signin-form] [data-password]', 'type')
  record('P0b', 'Sign-in: the eye button shows the typed password', signInShown === 'text', signInShown)
  const wrong = await win.waitForSelector('[data-signin-error]', { timeout: 10000 }).then((e) => e.textContent())
  await signIn('ADA@example.com', 'admin pass 123!')
  const back = await win.waitForSelector('[data-user-name]', { timeout: 10000 }).then(() => true).catch(() => false)
  record('P3', 'Wrong password: one generic message; email is not case-sensitive', /not right/.test(wrong) && back, wrong)

  // ---- sign up (both tabs are always there; later accounts are members) ----
  await signOut()
  const tabs = await win.evaluate(() => [!!document.querySelector('[data-tab-signin]'), !!document.querySelector('[data-tab-signup]')])
  const signUp = async (name, email, password) => {
    await win.click('[data-tab-signup]')
    await win.waitForSelector('[data-signup-form]', { timeout: 10000 })
    await win.fill('[data-signup-form] [data-name]', name)
    await win.fill('[data-signup-form] [data-email]', email)
    await win.fill('[data-signup-form] [data-password]', password)
    await win.fill('[data-signup-form] [data-password-repeat]', password)
    await win.click('[data-signup-form] [data-submit]')
  }
  await signUp('Sam Self', 'sam@example.com', 'member pass 9')
  const weak = await win.waitForSelector('[data-signup-error]', { timeout: 10000 }).then((e) => e.textContent()).catch(() => '')
  const ticks = await win.$$eval('[data-signup-form] [data-password-rule]', (els) => Object.fromEntries(els.map((e) => [e.getAttribute('data-password-rule'), e.getAttribute('data-ok')])))
  record('P3w', 'Sign up with a password without a special character: refused with what is missing; the list under the box ticks off the rest',
    /needs a special character/.test(weak) && ticks.length === '1' && ticks.letter === '1' && ticks.number === '1' && ticks.special === '0' && !(await win.evaluate(() => window.jsd.auth.state())).user, { weak, ticks })
  await signUp('Sam Self', 'sam@example.com', 'member pass 9!')
  await win.waitForSelector('[data-user-name]', { timeout: 15000 }).catch(() => {})
  const sam = await win.evaluate(() => window.jsd.auth.state())
  record('P3a', 'Sign up: Sign in and Sign up tabs shown; a later sign-up is a signed-in member', tabs[0] && tabs[1] && sam.user?.email === 'sam@example.com' && sam.user?.role === 'member', { tabs, user: sam.user && { email: sam.user.email, role: sam.user.role } })
  await signOut()
  await signUp('Copy Cat', 'ADA@example.com', 'another pass 1!')
  const taken = await win.waitForSelector('[data-signup-error]', { timeout: 10000 }).then((e) => e.textContent()).catch(() => '')
  record('P3b', 'Sign up with an email already used: refused, nobody signed in', /already exists/.test(taken) && !(await win.evaluate(() => window.jsd.auth.state())).user, taken)
  await win.click('[data-tab-signin]')
  await signIn('ada@example.com', 'admin pass 123!')
  await win.waitForSelector('[data-user-name]', { timeout: 10000 })

  // ---- projects ----
  await win.click('[data-nav="projects"]')
  await win.click('[data-new-project]')
  await win.click('[data-setup-mode] [data-option="manual"]')
  await win.fill('[data-field="name"]', 'Helpdesk Copilot')
  await win.fill('[data-field="description"]', 'Drafts first replies for support teams.')
  const keywordBoxes = await win.locator('[data-field="group-1"], [data-field="exclude"], [data-keywords-help]').count()
  await win.fill('[data-field="queries-reddit-1"]', 'helpdesk recommendation, small team')
  await win.fill('[data-field="queries-reddit-2"]', 'support backlog')
  await win.click('[data-save-project]')
  await win.waitForSelector('[data-project-name]', { timeout: 10000 })
  const projects = await win.evaluate(() => window.jsd.projects.list())
  const project = projects[0]
  record('P4', 'Project created from the form (no keyword boxes, AI match), cleaned, and made current', projects.length === 1 && project.name === 'Helpdesk Copilot'
    && keywordBoxes === 0 && project.matchingMode === 'ai'
    && JSON.stringify(project.platforms.reddit.searchQueries) === JSON.stringify(['helpdesk recommendation, small team', 'support backlog'])
    && await win.$eval('[data-project-switcher]', (s) => s.value) === project.id, { groups: project.requiredKeywordGroups, queries: project.platforms.reddit.searchQueries })

  await win.click('[data-edit-project]')
  await win.fill('[data-field="name"]', 'Helpdesk Copilot (EU)')
  await win.click('[data-save-project]')
  await win.waitForSelector('[data-project-name]:has-text("Helpdesk Copilot (EU)")', { timeout: 10000 })
  record('P5', 'Project edited', (await win.evaluate(() => window.jsd.projects.list()))[0].name === 'Helpdesk Copilot (EU)')

  // ---- the inbox, with posts written into the database ----
  const owner = withDb((d) => d.prepare('SELECT id FROM users LIMIT 1').get().id)
  const now = Date.now()
  const long = Array.from({ length: 14 }, (_, i) => `Line ${i + 1} of a long post about our helpdesk backlog.`).join('\n')
  withDb((d) => {
    const ins = d.prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, author_headline, community, posted_at, posted_at_approx, relative_time,
      first_seen_at, fetched_at, like_count, comment_count, share_count, view_count, keyword_matches, content_hash, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'new', ?, ?)`)
    for (let i = 0; i < 25; i += 1) {
      const platform = i < 10 ? 'linkedin' : i < 20 ? 'reddit' : 'x'
      // Post 2: a long paragraph on one line (Reddit posts often are) and a very
      // long unbroken link; neither may widen the inbox past the window.
      // Post 20 is long too: it moves onto page 1 while the Inbox is hidden (P8a).
      const body = i === 0 || i === 20 ? long : i === 1 ? 'Comparing Zendesk and Freshdesk for a team of five.' : i === 2 ? `Post 2 about a helpdesk backlog. ${'We triage every ticket by hand before answering it. '.repeat(40)}https://example.com/${'x'.repeat(600)}` : `Post ${i} about a helpdesk backlog.`
      ins.run(randomUUID(), owner, project.id, platform, `${platform}:${i}`, `https://example.com/${platform}/${i}`, platform === 'reddit' ? `Reddit title ${i}` : '',
        body, `Author ${i}`, platform === 'linkedin' ? 'Head of Support' : '', platform === 'reddit' ? 'sysadmin' : '', now - (i + 1) * 3_600_000, platform === 'linkedin' ? 1 : 0, platform === 'linkedin' ? `${i + 1}h` : '',
        now - i * 60_000, now - i * 60_000, i % 2 ? null : i * 3, i % 2 ? null : i, null, platform === 'x' ? 100 + i : null, JSON.stringify([['helpdesk'], ['backlog']]), `hash-${i}`, now, now)
    }
  })
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  await win.selectOption('[data-inbox-sort]', 'posted') // reload with the new rows
  await win.selectOption('[data-inbox-sort]', 'fetched')
  const firstPage = await until(async () => { const t = await win.textContent('[data-page-info]'); return /1–20 of 25/.test(t) ? t : null }, 10000)
  await win.click('[data-next-page]')
  const secondPage = await until(async () => { const t = await win.textContent('[data-page-info]'); return /21–25 of 25/.test(t) ? t : null }, 10000)
  record('P6', 'Inbox pages through stored posts (20 per page)', !!firstPage && !!secondPage, { firstPage, secondPage })
  await win.click('[data-prev-page]')   // back to page 1, where post 2 is
  await until(async () => /1–20 of 25/.test(await win.textContent('[data-page-info]')), 10000)
  await sleep(500)
  const overflow = await win.evaluate(() => { const m = document.querySelector('main'); return { scroll: m.scrollWidth, client: m.clientWidth } })
  record('P6a', 'Inbox fits the window: a long one-line paragraph or link wraps instead of adding a horizontal scroll bar', overflow.scroll <= overflow.client, overflow)

  const card0 = win.locator('[data-post]').first()
  const counts = await card0.locator('[data-count]').allTextContents()
  const unknownTitle = await win.locator('[data-post]').nth(1).locator('[data-count="likes"]').getAttribute('title')
  record('P7', 'Card shows original time, found time and counts; unknown counts are "—", not 0', /Posted about 1 h ago/.test(await card0.locator('[data-post-times]').textContent()) && counts[0] === '0' && /not available/.test(unknownTitle || ''), { counts, unknownTitle })
  const seeMore = card0.locator('[data-see-more]')
  const hadMore = (await seeMore.textContent()) === 'See more'
  await seeMore.click()
  record('P8', 'Long posts: See more / See less', hadMore && (await seeMore.textContent()) === 'See less')

  // A long post that is first drawn while the Inbox is hidden still gets "See more"
  // (dismissing post 3 on another screen moves post 20 onto page 1).
  const ids = withDb((d) => Object.fromEntries(d.prepare("SELECT external_id, id FROM discovered_posts WHERE external_id IN ('linkedin:3', 'x:20')").all().map((r) => [r.external_id, r.id])))
  await win.click('[data-nav="dashboard"]')
  await win.evaluate((id) => window.jsd.posts.setStatus(id, 'dismissed'), ids['linkedin:3'])
  await until(async () => (await win.locator(`[data-post="${ids['x:20']}"]`).count()) > 0, 10000)
  await sleep(300)
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  const lateMore = await until(async () => (await win.locator(`[data-post="${ids['x:20']}"] [data-see-more]`).count()) > 0, 5000)
  record('P8a', 'A long post first drawn while the Inbox was hidden still shows See more', !!lateMore)
  await win.evaluate((id) => window.jsd.posts.setStatus(id, 'new'), ids['linkedin:3'])
  await until(async () => (await win.locator(`[data-post="${ids['linkedin:3']}"]`).count()) > 0, 10000)

  await win.fill('[data-inbox-search]', 'freshd')
  const searched = await until(async () => { const t = await win.textContent('[data-page-info]').catch(() => ''); return /1–1 of 1/.test(t) ? await win.locator('[data-post-body]').first().textContent() : null }, 10000)
  record('P9', 'Full-text search (word prefix) narrows the inbox', /Zendesk and Freshdesk/.test(searched || ''), searched)
  await win.fill('[data-inbox-search]', '')
  await win.click('[data-platform-filter="reddit"]')
  const redditOnly = await until(async () => { const t = await win.textContent('[data-page-info]').catch(() => ''); return /of 10$/.test(t.trim()) ? t : null }, 10000)
  record('P10', 'Platform filter with counts', !!redditOnly && (await win.locator('[data-post-title]').count()) > 0, redditOnly)
  await win.click('[data-platform-filter="reddit"]')

  await until(async () => /of 25/.test(await win.textContent('[data-page-info]')), 10000)
  await win.locator('[data-inbox-list] [data-dismiss]').first().click()
  const afterDismiss = await until(async () => { const t = await win.textContent('[data-page-info]'); return /of 24/.test(t) ? t : null }, 10000)
  const dismissedCount = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM discovered_posts WHERE status = 'dismissed'").get().n)
  record('P11', 'Dismiss moves a post out of New', !!afterDismiss && dismissedCount === 1, afterDismiss)

  // A reply posted by hand and marked replied: recorded against the post; the app never comments itself.
  const firstId = await win.locator('[data-post]').first().getAttribute('data-post')
  const reply = await win.evaluate((id) => window.jsd.posts.markReplied(id, 'We split triage from answering; it halved our backlog.'), firstId)
  const recorded = await until(async () => withDb((d) => d.prepare('SELECT status, post_id, project_id, job_id FROM comments WHERE post_id = ?').get(firstId)), 10000)
  const autoComment = await win.evaluate(() => window.jsd.jobs.run({ kind: 'comment', platform: 'reddit', args: { url: 'https://www.reddit.com/r/x/comments/1', text: 'hi' } }))
  record('P12', 'Reply marked replied: recorded with its post and project, post commented; a comment job is refused',
    reply.ok && reply.value.status === 'commented' && recorded?.status === 'posted' && recorded.job_id === null && recorded.project_id === project.id && !autoComment.ok,
    { error: reply.error, recorded, autoComment: autoComment.error })

  // With the comment's own link: refused when it is not a comment link; otherwise tracked by its ID at once.
  const second = await win.locator('[data-post]').nth(1).getAttribute('data-post')
  const { platform: secondPlatform, url: secondUrl } = withDb((d) => d.prepare('SELECT platform, url FROM discovered_posts WHERE id = ?').get(second))
  const goodLink = { x: 'https://x.com/me/status/123456789', reddit: `${secondUrl.replace(/\/?$/, '/')}_/zz9/`.replace(/(\/comments\/[a-z0-9]+)\/.*$/i, '$1/_/zz9/'), linkedin: `https://www.linkedin.com/feed/update/urn:li:activity:1?commentUrn=${encodeURIComponent('urn:li:comment:(activity:1,2)')}` }[secondPlatform]
  const badReply = await win.evaluate((id) => window.jsd.posts.markReplied(id, 'Linked reply', undefined, 'https://example.com/nope'), second)
  const linked = await win.evaluate(([id, link]) => window.jsd.posts.markReplied(id, 'Linked reply', undefined, link), [second, goodLink])
  const linkedRow = withDb((d) => d.prepare('SELECT external_id, comment_url, id_source FROM comments WHERE post_id = ?').get(second))
  record('P12b', 'Mark as replied with the comment link: a wrong link is refused; a right one is tracked by its ID',
    !badReply.ok && linked.ok && linkedRow?.id_source === 'pasted' && !!linkedRow.external_id && !!linkedRow.comment_url,
    { platform: secondPlatform, bad: badReply.error, error: linked.error, linkedRow })

  // Discovery for the project: runs per enabled platform; here every platform says why it could not.
  await win.click('[data-discover]')
  const runs = await win.waitForSelector('[data-discovery-results]', { timeout: 120000 }).then((e) => e.textContent()).catch(() => '')
  const logged = withDb((d) => d.prepare("SELECT platform, status FROM activity_log WHERE action = 'discovery_run'").all())
  record('P13', 'Find new posts: runs the project on its platforms and reports each result', /Not signed in to Reddit/.test(runs) && logged.some((r) => r.platform === 'reddit' && r.status === 'failure'), { runs: runs.slice(0, 120), logged })

  // ---- people and roles ----
  // No Users tab, even for an administrator; no role under the name. People join with Sign up (here through the API).
  const adminUsersNav = await win.locator('[data-nav="users"]').count()
  const userMenu = await win.locator('[data-user-menu]').textContent()
  await win.evaluate(() => window.jsd.users.create({ name: 'Max Member', email: 'max@example.com', password: 'member pass 1!', role: 'member' }))
  const listed = await win.evaluate(() => window.jsd.users.list()).then((l) => l.some((u) => u.email === 'max@example.com'))
  record('P14', 'No Users tab and no "Administrator" under the name; a new member is saved', adminUsersNav === 0 && !/Administrator/.test(userMenu) && listed, { adminUsersNav, userMenu, listed })
  const me = (await win.evaluate(() => window.jsd.auth.state())).user
  const demote = await win.evaluate((id) => window.jsd.users.update(id, { role: 'member' }), me.id)
  record('P15', 'The last active administrator cannot be demoted', !demote.ok && /at least one active administrator/.test(demote.error), demote.error)

  await signOut()
  await signIn('max@example.com', 'member pass 1!')
  await win.waitForSelector('[data-user-name]', { timeout: 10000 })
  const memberView = await win.evaluate(async () => ({
    projects: (await window.jsd.projects.list()).length,
    jobs: (await window.jsd.jobs.list()).length,
    users: await window.jsd.users.list().then(() => 'allowed', (e) => String(e.message)),
    posts: await window.jsd.posts.query({ projectId: 'x' }).then((r) => r.ok),
  }))
  const usersNav = await win.locator('[data-nav="users"]').count()
  record('P16', "A member sees only their own work: no other projects or jobs, no Users", memberView.projects === 0 && memberView.jobs === 0 && /administrator/.test(memberView.users) && !memberView.posts && usersNav === 0, memberView)
  const memberProject = await win.evaluate(() => window.jsd.projects.create({ name: 'Max project', description: '', context: '', brandRules: '', matchingMode: 'strict', requiredKeywordGroups: [], excludeKeywords: [], autoGenerate: false, platforms: { reddit: { platform: 'reddit', enabled: true, searchQueries: ['helpdesk'], requiredKeywordGroups: [], excludeKeywords: [], filters: {} } } }))
  const otherProject = await win.evaluate((id) => window.jsd.posts.query({ projectId: id }), project.id)
  record('P17', "A member cannot open someone else's project", memberProject.ok && !otherProject.ok, otherProject.error)

  await signOut()
  await signIn('ada@example.com', 'admin pass 123!')
  await win.waitForSelector('[data-user-name]', { timeout: 10000 })
  const adminSees = (await win.evaluate(() => window.jsd.projects.list())).map((p) => `${p.name} (${p.ownerName})`)
  record('P18', "Administrators see everyone's projects with their owner", adminSees.includes('Max project (Max Member)') && adminSees.length === 2, adminSees)

  const max = (await win.evaluate(() => window.jsd.users.list())).find((u) => u.email === 'max@example.com')
  await win.evaluate((id) => window.jsd.users.update(id, { active: false }), max.id)
  await signOut()
  await signIn('max@example.com', 'member pass 1!')
  const off = await win.waitForSelector('[data-signin-error]', { timeout: 10000 }).then((e) => e.textContent())
  record('P19', 'A switched-off person cannot sign in', /switched off/.test(off), off)

  let locked = ''
  for (let i = 0; i < 11; i += 1) {
    const r = await win.evaluate(() => window.jsd.auth.signIn({ email: 'nobody@example.com', password: 'guess' }))
    locked = r.error
  }
  record('P20', 'Ten wrong attempts lock that email for 15 minutes', /Too many attempts/.test(locked), locked)

  await signIn('ada@example.com', 'admin pass 123!')
  await win.waitForSelector('[data-user-name]', { timeout: 10000 })
  await win.click('[data-nav="projects"]')
  await win.locator('[data-edit-project]').first().click()
  await win.click('[data-delete-project]')
  const remaining = await until(async () => { const l = await win.evaluate(() => window.jsd.projects.list()); return l.length === 1 ? l : null }, 10000)
  const kept = withDb((d) => d.prepare('SELECT COUNT(*) AS n FROM discovered_posts').get().n)
  record('P21', 'Deleting a project hides it; its posts stay for reports', !!remaining && kept === 25, { remaining: remaining?.map((p) => p.name), postsKept: kept })
} finally {
  await app.close().catch(() => {})
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
fs.writeFileSync(path.join(root, 'test', 'e2e-users-projects-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`\nPASS ${results.length - failed} · FAIL ${failed}`)
process.exit(failed ? 1 : 0)
