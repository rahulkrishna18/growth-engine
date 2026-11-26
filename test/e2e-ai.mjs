// Phases 4 and 5 in the real app: AI replies (suggest, why, regenerate,
// versions, edit and post), Draft with AI in Compose, Settings → AI, the
// project's automatic-suggestions option, the narrow-window sidebar. Test mode
// (JSD_AI_FAKE=1): canned answers, no AI service is called, nothing costs.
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
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-ai-'))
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
  // Links opened in the browser are kept here, not opened.
  await app.evaluate(({ shell }) => { globalThis.opened = []; shell.openExternal = async (url) => { globalThis.opened.push(url) } })

  await win.waitForSelector('[data-setup-form]', { timeout: 15000 })
  await win.uncheck('[data-setup-form] [data-remember]')
  await win.fill('[data-setup-form] [data-name]', 'Ada Admin')
  await win.fill('[data-setup-form] [data-email]', 'ada@example.com')
  await win.fill('[data-setup-form] [data-password]', 'admin pass 123!')
  await win.fill('[data-setup-form] [data-password-repeat]', 'admin pass 123!')
  await win.click('[data-setup-form] [data-submit]')
  await win.waitForSelector('[data-user-name]', { timeout: 15000 })

  // ---- the project, with automatic suggestions on ----
  await win.click('[data-nav="projects"]')
  await win.click('[data-new-project]')
  await win.click('[data-setup-mode] [data-option="manual"]')
  await win.fill('[data-field="name"]', 'Helpdesk Copilot')
  await win.fill('[data-field="description"]', 'Drafts first replies for support teams.')
  await win.fill('[data-field="queries-reddit-1"]', 'helpdesk backlog')
  const autoBox = await win.locator('[data-field="autoGenerate"]').count()
  await win.click('[data-save-project]')
  await win.waitForSelector('[data-project-name]', { timeout: 10000 })
  // D12: no "suggest replies automatically" in the editor; still tested here, switched on through the API.
  const saved = (await win.evaluate(() => window.jsd.projects.list()))[0]
  const project = (await win.evaluate(async (p) => window.jsd.projects.update(p.id, { ...p, autoGenerate: true }), saved)).value
  record('A1', 'Project editor: no "suggest replies automatically" (D12), saved off; the API can still switch it on', autoBox === 0 && saved?.autoGenerate === false && project?.autoGenerate === true, { autoBox, autoGenerate: project?.autoGenerate })

  // ---- two posts in the inbox ----
  const owner = withDb((d) => d.prepare('SELECT id FROM users').get().id)
  const now = Date.now()
  const postIds = [randomUUID(), randomUUID()]
  withDb((d) => {
    const ins = d.prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, author_headline, community, posted_at, posted_at_approx, relative_time,
      first_seen_at, fetched_at, like_count, comment_count, share_count, view_count, keyword_matches, content_hash, status, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, 0, '', ?, ?, 3, 2, NULL, NULL, ?, ?, 'new', ?, ?)`)
    ins.run(postIds[0], owner, project.id, 'reddit', 'reddit:a', 'https://example.com/reddit/a', 'Helpdesk for a team of five?', 'Every agent answers the same questions differently and the backlog keeps growing.', 'u/quiet_ops', 'sysadmin', now - 3_600_000, now, now, JSON.stringify([['helpdesk']]), 'hash-a', now, now)
    ins.run(postIds[1], owner, project.id, 'reddit', 'reddit:b', 'https://example.com/reddit/b', 'Support desk backlog after launch', 'Our support desk backlog doubled after launch week.', 'u/launch_ops', 'startups', now - 7_200_000, now - 60_000, now - 60_000, JSON.stringify([['support desk']]), 'hash-b', now, now)
  })
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  await win.selectOption('[data-inbox-sort]', 'posted') // reload with the new rows
  await win.selectOption('[data-inbox-sort]', 'fetched')
  await until(async () => /of 2/.test(await win.textContent('[data-page-info]')), 10000)
  const card = win.locator('[data-inbox-list] > *', { has: win.locator(`[data-post="${postIds[0]}"]`) })

  // ---- Suggest a reply: a draft in the editor; no "Why this post?" (the match line above the post says why) ----
  await card.locator('[data-ai-suggest]').click()
  await card.locator('[data-version]').waitFor({ timeout: 10000 })
  const first = await card.locator('[data-reply]').inputValue()
  const badges = await card.locator('[data-reply-panel]').textContent()
  const whyPostGone = (await card.locator('[data-toggle="why-post"], [data-ai-why]').count()) === 0
  record('A2', 'Suggest a reply: the drafted reply is in the editor; no "Why this post?" or fit badge', /Test reply/.test(first) && /version 1 of 1/.test(badges) && /No mention/.test(badges) && !/fit ·/.test(badges) && whyPostGone, { first: first.slice(0, 40), whyPostGone })

  await card.locator('[data-toggle="why-comment"]').click()
  const whyComment = await card.locator('[data-panel="why-comment"]').textContent().catch(() => '')
  record('A3', '"Why this comment?" explains the draft', /canned reply that answers the post/.test(whyComment), whyComment.slice(0, 80))

  // ---- Regenerate with a chosen angle: a second version; versions can be browsed ----
  await card.locator('[data-regen-angle]').selectOption('question')
  await card.locator('[data-ai-regenerate]').click()
  const second = await until(async () => { const v = await card.locator('[data-reply]').inputValue(); return v !== first && /Test version/.test(v) ? v : null }, 10000)
  const v2 = await card.locator('[data-version]').textContent()
  record('A4', 'Regenerate: a new version with the chosen angle, numbered 2 of 2', !!second && /question/.test(second) && /version 2 of 2/.test(v2) && /A real question/.test(await card.locator('[data-reply-panel]').textContent()), { second: second?.slice(0, 50), v2 })

  await card.locator('[data-version] button[title="Previous version"]').click()
  const back = await until(async () => { const v = await card.locator('[data-reply]').inputValue(); return v === first ? v : null }, 5000)
  const v1 = await card.locator('[data-version]').textContent()
  await card.locator('[data-version] button[title="Next version"]').click()
  const forward = await until(async () => (await card.locator('[data-reply]').inputValue()) === second, 5000)
  record('A5', 'Versions: back to 1 of 2 shows the first draft, forward shows the second', !!back && /version 1 of 2/.test(v1) && !!forward, v1)

  // ---- Edit, then Copy & open: copied, the post opened; nothing posted until marked replied ----
  await card.locator('[data-reply]').fill(`${second} We did this in a week.`)
  const editedBadge = await card.locator('[data-reply-panel]').textContent()
  await card.locator('[data-copy-open]').click()
  await card.locator('[data-copied]').waitFor({ timeout: 10000 })
  const clip = await app.evaluate(({ clipboard }) => clipboard.readText())
  const opened = await app.evaluate(() => globalThis.opened)
  const postUrl = withDb((d) => d.prepare('SELECT url FROM discovered_posts WHERE id = ?').get(postIds[0])?.url)
  const beforeMark = withDb((d) => d.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?').get(postIds[0]).n)
  const commentJobs = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'comment'").get().n)
  record('A6', 'Copy & open: the edited reply is copied and the post opened; no comment job, nothing recorded yet',
    /Edited/.test(editedBadge) && /in a week\.$/.test(clip) && opened.at(-1) === postUrl && beforeMark === 0 && commentJobs === 0, { clip: clip.slice(-20), opened, beforeMark, commentJobs })
  await card.locator('[data-mark-replied]').click()
  const comment = await until(async () => withDb((d) => d.prepare('SELECT status, suggestion_id, edited, text, job_id FROM comments WHERE post_id = ?').get(postIds[0])), 10000)
  const secondId = withDb((d) => d.prepare("SELECT id FROM ai_suggestions WHERE post_id = ? AND kind = 'regenerate'").get(postIds[0])?.id)
  const postStatus = withDb((d) => d.prepare('SELECT status FROM discovered_posts WHERE id = ?').get(postIds[0])?.status)
  record('A6b', 'Mark as replied: recorded as posted with its suggestion and "edited"; the post is commented',
    comment?.status === 'posted' && comment.job_id === null && comment.suggestion_id === secondId && comment.edited === 1 && /in a week\.$/.test(comment.text) && postStatus === 'commented',
    { comment: comment && { ...comment, text: comment.text.slice(-20) }, postStatus })

  // ---- Suggest a reply with a promotion level ----
  const card2 = win.locator('[data-inbox-list] > *', { has: win.locator(`[data-post="${postIds[1]}"]`) })
  await card2.locator('[data-reply-panel] select').first().selectOption('none')
  await card2.locator('[data-ai-suggest]').click()
  const s2 = await until(async () => { const v = await card2.locator('[data-reply]').inputValue(); return /Test reply/.test(v) ? v : null }, 10000)
  const stored = withDb((d) => d.prepare('SELECT kind, requested_promotion, promotion_type FROM ai_suggestions WHERE post_id = ?').all(postIds[1]))
  record('A7', '"Suggest a reply" with "No mention": stored with what was asked for; "why" stays closed', !!s2 && stored.length === 1 && stored[0].requested_promotion === 'none'
    && (await card2.locator('[data-panel="why-post"]').count()) === 0, stored)

  // ---- stored: the inbox query brings back the latest version (the box keeps the hand edits) ----
  const listed = await win.evaluate((projectId) => window.jsd.posts.query({ projectId, status: 'all' }), project.id)
  const latest = listed.value?.items.find((p) => p.id === postIds[0])?.ai
  record('A8', 'Suggestions are stored: the inbox gets the latest version, its number and the post explanation', latest?.comment === second && latest.version === 2 && latest.versions === 2 && /inconsistent answers/.test(latest.whyPost), latest && { version: latest.version, angle: latest.angle })

  // ---- After a reply is posted: the composer closes (no second click posts the same draft) ----
  const postedText = s2.trim()
  withDb((d) => d.prepare(`INSERT INTO comments (id, user_id, project_id, post_id, platform, post_url, text, status, created_at, posted_at)
    VALUES (?, ?, ?, ?, 'reddit', 'https://example.com/reddit/b', ?, 'posted', ?, ?)`).run(randomUUID(), owner, project.id, postIds[1], postedText, Date.now(), Date.now()))
  await win.selectOption('[data-inbox-sort]', 'posted') // reload with the posted reply
  await win.selectOption('[data-inbox-sort]', 'fetched')
  const closed = await card2.locator('[data-replied]').waitFor({ timeout: 10000 }).then(() => true).catch(() => false)
  const noReplyButton = (await card2.locator('[data-copy-open]').count()) === 0
  await card2.locator('[data-write-another]').click()
  const emptyBox = await card2.locator('[data-reply]').inputValue().catch(() => 'missing')
  await card2.locator('[data-reply]').fill(postedText)
  await card2.locator('[data-copy-open]').click()
  const dup = await card2.locator('[data-reply-result]').textContent({ timeout: 10000 }).catch(() => '')
  record('A8b', 'Posted reply: composer closed, "Write another reply" opens an empty box, the same text is refused',
    closed && noReplyButton && emptyBox === '' && /already posted/.test(dup), { closed, noReplyButton, emptyBox, dup })

  // ---- Compose → Draft with AI ----
  await win.click('[data-nav="compose"]')
  await win.locator('[data-ai-draft-toggle]:visible').click()
  await win.locator('[data-ai-brief]:visible').fill('Why fixing the knowledge base comes before buying more support tools')
  await win.locator('[data-ai-draft]:visible').click()
  const linkedinText = await until(async () => { const v = await win.inputValue('[data-compose-text="linkedin"]'); return /Test draft/.test(v) ? v : null }, 10000)
  const notes = await win.locator('[data-ai-draft-notes]:visible').textContent().catch(() => '')
  record('A9', 'Compose (LinkedIn): Draft with AI fills the editor and lists the claims to check', !!linkedinText && /many teams/.test(notes), { notes: notes.slice(0, 90) })

  // ---- Compose: Copy & open instead of publishing (LinkedIn, X) ----
  await win.locator('[data-compose-copy-open="linkedin"]').click()
  await win.locator('[data-compose-copied="linkedin"]').waitFor({ timeout: 5000 })
  const liClip = await app.evaluate(({ clipboard }) => clipboard.readText())
  const liOpened = await app.evaluate(() => globalThis.opened.at(-1))
  await win.fill('[data-compose-link="linkedin"]', 'https://www.linkedin.com/posts/ada_knowledge-base-activity-7400000000000000001-AbCd')
  await win.click('[data-compose-mark-posted="linkedin"]')
  await win.locator('[data-compose-posted="linkedin"]').waitFor({ timeout: 5000 })
  const liRow = withDb((d) => d.prepare("SELECT status, url, ai_suggestion_id FROM created_posts WHERE platform = 'linkedin' ORDER BY created_at DESC").get())
  const publishJobs = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'publish'").get().n)
  record('A9b', 'Compose (LinkedIn): Copy & open copies the post and opens LinkedIn\'s post box; Mark as posted records it with its link; nothing published by the app',
    linkedinText && liClip === linkedinText.trim() && liOpened === 'https://www.linkedin.com/feed/?shareActive=true'
    && liRow?.status === 'published' && liRow.url === 'https://www.linkedin.com/feed/update/urn:li:activity:7400000000000000001/' && !!liRow.ai_suggestion_id && publishJobs === 0,
    { liOpened, liRow, publishJobs })
  await win.click('[data-option="x"]')
  await win.fill('[data-compose-text="x"]', 'Fix the knowledge base before buying more tools.')
  await win.locator('[data-compose-copy-open="x"]').click()
  const xOpened = await until(async () => { const u = await app.evaluate(() => globalThis.opened.at(-1)); return /intent\/post/.test(u) ? u : null }, 5000)
  await win.fill('[data-compose-link="x"]', 'https://example.com/not-x')
  await win.click('[data-compose-mark-posted="x"]')
  const xError = await win.textContent('[data-compose-error="x"]', { timeout: 5000 }).catch(() => '')
  const xBefore = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM created_posts WHERE platform = 'x'").get().n)
  await win.fill('[data-compose-link="x"]', '')
  await win.click('[data-compose-mark-posted="x"]')
  await win.locator('[data-compose-posted="x"]').waitFor({ timeout: 5000 })
  const xPosted = await win.textContent('[data-compose-posted="x"]')
  const xRow = withDb((d) => d.prepare("SELECT status, url, body FROM created_posts WHERE platform = 'x' ORDER BY created_at DESC").get())
  record('A9c', 'Compose (X): opens X with the post filled in; a wrong link is refused; without a link it is recorded and looked for on the next Check',
    xOpened === `https://x.com/intent/post?text=${encodeURIComponent('Fix the knowledge base before buying more tools.')}` && /isn't a link to a post on X/.test(xError)
    && xBefore === 0 && xRow?.status === 'published' && xRow.url === null && /looks for it among your latest X posts on the next Check/.test(xPosted), { xOpened, xError, xBefore, xRow })
  // Add link afterwards on the posted card: a wrong link is refused; the right one is saved for Analytics.
  await win.fill('[data-compose-later-link="x"]', 'https://x.com/Ada')
  await win.click('[data-compose-add-link="x"]')
  const laterError = await win.textContent('[data-compose-error="x"]', { timeout: 5000 }).catch(() => '')
  await win.fill('[data-compose-later-link="x"]', 'https://twitter.com/Ada/status/555?s=20')
  await win.click('[data-compose-add-link="x"]')
  const laterUrl = await until(async () => withDb((d) => d.prepare("SELECT url FROM created_posts WHERE platform = 'x' ORDER BY created_at DESC").get()?.url), 5000)
  record('A9d', 'Compose (X): Add link afterwards on the posted card; a wrong link is refused, the right one saved in its standard form',
    /isn't a link to a post on X/.test(laterError) && laterUrl === 'https://x.com/Ada/status/555' && !!await until(async () => (await win.locator('[data-compose-add-link="x"]').count()) === 0, 5000), { laterError, laterUrl })
  // Not posted after all (Compose): a post marked posted without being posted is taken back; its text returns.
  await win.fill('[data-compose-text="x"]', 'A post I meant to publish but did not.')
  await win.locator('[data-compose-copy-open="x"]').click()
  await win.click('[data-compose-mark-posted="x"]')
  await win.locator('[data-compose-posted="x"]').waitFor({ timeout: 5000 })
  const markedRow = withDb((d) => d.prepare("SELECT id, created_at, opened_at FROM created_posts WHERE body = 'A post I meant to publish but did not.'").get())
  await win.click('[data-compose-not-posted-after-all="x"]')
  const backInEditor = await until(async () => (await win.inputValue('[data-compose-text="x"]')) === 'A post I meant to publish but did not.', 5000)
  const goneRow = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM created_posts WHERE body = 'A post I meant to publish but did not.'").get().n)
  record('A9e', 'Compose: "Not posted after all" takes a post back (no longer recorded) and puts its text back; the copy time was recorded',
    !!markedRow && markedRow.created_at <= markedRow.opened_at && !!backInEditor && goneRow === 0, { markedRow, goneRow })
  await win.fill('[data-compose-text="x"]', '')
  await win.click('[data-option="linkedin"]')

  await win.click('[data-option="reddit"]')
  await win.locator('[data-ai-draft-toggle]:visible').click()
  await win.locator('[data-ai-brief]:visible').fill('How small teams keep support backlogs down')
  await win.locator('[data-ai-draft]:visible').click()
  const redditDraft = await until(async () => { const t = await win.inputValue('[data-reddit-title]'); const b = await win.inputValue('[data-reddit-body]'); return t && /Test draft/.test(b) ? { t, b: b.slice(0, 30) } : null }, 10000)
  record('A10', 'Compose (Reddit): Draft with AI fills the title and the text', !!redditDraft, redditDraft)

  const drafts = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM ai_suggestions WHERE kind = 'post_draft'").get().n)
  const usage = withDb((d) => d.prepare('SELECT kind, ok FROM ai_usage ORDER BY id').all())
  record('A11', 'Every AI request is logged (usage), drafts are stored', drafts === 2 && usage.length === 5 && usage.every((u) => u.ok === 1), { drafts, usage: usage.map((u) => u.kind) })

  // ---- Settings → AI ----
  await win.click('[data-nav="settings"]')
  const source = await win.textContent('[data-ai-source]')
  await win.click('[data-ai-test]')
  const tested = await win.textContent('[data-ai-message]', { timeout: 10000 }).catch(() => '')
  const usageText = await win.textContent('[data-ai-settings]')
  record('A12', 'Settings → AI (administrator): status, test, usage', /test mode/.test(source) && /Test mode/.test(tested) && /5\s*requests/.test(usageText), { source: source.slice(0, 60), tested })

  // ---- writing style (T07): learned from pasted text; drafts are checked for copied words ----
  await win.click('[data-style-platform] [data-option="reddit"]')
  await win.waitForSelector('[data-style-learn]', { timeout: 10000 })
  const learnPlatformDisabled = await win.locator('[data-style-learn-platform]').isDisabled()   // Reddit is not connected here
  const mine = [
    "Honestly, we've tried this. It didn't scale past a dozen people, so we split the work by customer.",
    "That said, I'd start smaller. Pick one queue, organise it properly, and see what breaks first.",
    "Fair point. I don't think tooling is the problem, it's the habit of answering everything at once.",
    "In my experience agreeing on one source of truth for answers is the bit everyone skips, and the colour coding fades.",
    "We've had better luck with a short checklist. It's boring, but it works for new people.",
  ]
  await win.fill('[data-style-paste]', mine.join('\n\n'))
  await win.click('[data-style-add]')
  await win.waitForSelector('[data-style-message]', { timeout: 10000 })
  const readyText = await win.textContent('[data-style-available]')
  await win.click('[data-style-learn]')
  await win.waitForSelector('[data-style-description]', { timeout: 30000 })
  const styleDesc = await win.inputValue('[data-style-description]')
  const styleWords = await win.textContent('[data-style-words]')
  const measured = await win.textContent('[data-style-measured]')
  const fromText = await win.textContent('[data-style-from]')
  const usedStyle = withDb((d) => d.prepare("SELECT kind FROM ai_usage WHERE kind = 'style_profile'").all().length)
  record('A15', 'Writing style: pasted samples learned (one AI request); a description without quotes, style words without names, the measured lines; no platform read offered while not connected',
    /5 pasted/.test(readyText) && /short, direct sentences/.test(styleDesc) && !/agreeing on one source|tried this|didn't scale/i.test(styleDesc) && /honestly/.test(styleWords) && !/Salesforce/.test(styleWords)
    && /British spelling/.test(measured) && /Learned from 5 English posts and comments/.test(fromText) && /never replies and posts made in this app/.test(fromText) && !/made in the app/.test(readyText) && usedStyle === 1 && learnPlatformDisabled,
    { readyText, styleDesc, styleWords, measured, fromText, usedStyle, learnPlatformDisabled })
  // A reply drafted for Reddit now: the test reply repeats "agreeing on one source of truth for answers" → warned.
  const styled = randomUUID()
  withDb((d) => d.prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, author_headline, community, posted_at, posted_at_approx, relative_time,
      first_seen_at, fetched_at, like_count, comment_count, share_count, view_count, keyword_matches, content_hash, status, created_at, updated_at)
      VALUES (?, ?, ?, 'reddit', 'reddit:c', 'https://example.com/reddit/c', 'Answers all over the place', 'Our agents all answer differently.', 'u/c', '', 'sysadmin', ?, 0, '', ?, ?, 1, 0, NULL, NULL, ?, 'hash-c', 'new', ?, ?)`)
    .run(styled, owner, project.id, Date.now(), Date.now(), Date.now(), JSON.stringify([['helpdesk']]), Date.now(), Date.now()))
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  await win.selectOption('[data-inbox-sort]', 'posted')
  await win.selectOption('[data-inbox-sort]', 'fetched')
  const card3 = win.locator('[data-inbox-list] > *', { has: win.locator(`[data-post="${styled}"]`) })
  await card3.locator('[data-ai-suggest]').click()
  await card3.locator('[data-toggle="why-comment"]').waitFor({ timeout: 15000 })
  const readFirst = await card3.locator('[data-reply-panel]').textContent()
  await card3.locator('[data-toggle="why-comment"]').click()
  const copyWatch = await card3.locator('[data-watch-out]').textContent({ timeout: 5000 }).catch(() => '')
  record('A16', 'A reply draft that repeats the person\'s earlier words is flagged before posting ("Read before posting", then the reason)',
    /Read before posting/.test(readFirst) && /repeats words from your earlier writing \(".*agreeing on one source/.test(copyWatch), copyWatch)
  // Refresh reminder where replies are written: last read from Reddit 31 days ago → asked in the Inbox; "Not now" holds.
  withDb((d) => d.prepare("UPDATE style_profiles SET platform_read_at = ? WHERE platform = 'reddit'").run(Date.now() - 31 * 86_400_000))
  await win.click('[data-nav="projects"]')
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  const reminder = await win.textContent('[data-style-reminder]', { timeout: 10000 }).catch(() => '')
  const refreshOff = await win.locator('[data-style-reminder-refresh="reddit"]').isDisabled().catch(() => null)   // Reddit not connected here
  await win.click('[data-style-reminder-not-now="reddit"]')
  const gone = await until(async () => (await win.locator('[data-style-reminder]').count()) === 0, 5000)
  await win.click('[data-nav="projects"]')
  await win.click('[data-nav="inbox"]')
  await win.selectOption('[data-inbox-match]', 'all') // keywords hidden: every project uses AI match, Strong is the default filter
  await win.waitForSelector('[data-inbox-list]', { timeout: 10000 })
  const stillGone = (await win.locator('[data-style-reminder]').count()) === 0
  const snoozed = withDb((d) => d.prepare("SELECT value FROM settings WHERE key = 'styleRefreshSnooze:reddit'").get()?.value)
  const readJobs = withDb((d) => d.prepare("SELECT COUNT(*) AS n FROM jobs WHERE kind = 'readHistory'").get().n)
  record('A17', 'Refresh reminder in the Inbox after 30 days; "Not now" hides it for a week; nothing read without a click',
    /Reddit writing style was last read from Reddit over 30 days ago/.test(reminder) && refreshOff === true && !!gone && stillGone && Number(snoozed) > Date.now() + 6 * 86_400_000 && readJobs === 0,
    { reminder: reminder.slice(0, 90), refreshOff, gone, stillGone, snoozed, readJobs })
  // Not posted after all (Inbox): the reply is taken back, the post is new again, the same text can be copied again.
  await card3.locator('[data-copy-open]').click()
  await card3.locator('[data-mark-replied]').click()
  await until(async () => withDb((d) => d.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?').get(styled).n) === 1, 5000)
  const noNotice = (await win.locator('[data-inbox-replied]').count()) === 0      // no "Marked as replied" notice (Rahul 18 Nov)
  const handRow = withDb((d) => d.prepare('SELECT created_at, posted_at, job_id FROM comments WHERE post_id = ?').get(styled))
  await win.click('[data-option="commented"]')                                     // the undo sits on the replied post
  await card3.locator('[data-not-posted-after-all]').click()
  const undone = await until(async () => withDb((d) => d.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ?').get(styled).n) === 0, 5000)
  const status3 = withDb((d) => d.prepare('SELECT status FROM discovered_posts WHERE id = ?').get(styled).status)
  await win.click('[data-option="new"]')
  await card3.locator('[data-copy-open]').waitFor({ timeout: 10000 })                // back in New
  await card3.locator('[data-copy-open]').click()
  const copiedAgain = await card3.locator('[data-copied]').waitFor({ timeout: 5000 }).then(() => true).catch(() => false)
  record('A18', 'Inbox: no notice after Mark as replied; "Not posted after all" on the replied post takes the reply back (post new again) and the same text can be copied again; the copy time was recorded',
    noNotice && !!handRow && handRow.created_at <= handRow.posted_at && handRow.job_id === null && !!undone && status3 === 'new' && copiedAgain, { noNotice, handRow, status3, copiedAgain })
  await card3.locator('[data-not-posted]').click()
  await win.click('[data-nav="settings"]')

  // ---- the narrow window: the sidebar becomes an icon rail ----
  const resize = (w) => app.evaluate(({ BrowserWindow }, w) => { const b = BrowserWindow.getAllWindows().find((x) => x.isVisible()); b.setSize(w, 800) }, w)
  await resize(1000)
  const narrow = await until(async () => { const b = await win.locator('[data-sidebar]').boundingBox(); return b && b.width < 100 ? b.width : null }, 5000)
  const labelHidden = !(await win.locator('[data-nav="inbox"] span').first().isVisible())
  await win.click('[data-nav="projects"]')
  const navWorks = await win.locator('[data-project-name]').first().isVisible()
  await resize(1280)
  const wide = await until(async () => { const b = await win.locator('[data-sidebar]').boundingBox(); return b && b.width > 200 ? b.width : null }, 5000)
  record('A13', 'Narrow window: icon rail with working navigation; wide again: full sidebar', !!narrow && labelHidden && navWorks && !!wide, { narrow, wide })

  // ---- a member: sees the status, cannot change AI settings ----
  await win.evaluate(() => window.jsd.users.create({ name: 'Max Member', email: 'max@example.com', password: 'member pass 1!', role: 'member' }))
  await win.click('[data-sign-out]')
  await win.waitForSelector('[data-signin-form]', { timeout: 10000 })
  await win.fill('[data-signin-form] [data-email]', 'max@example.com')
  await win.fill('[data-signin-form] [data-password]', 'member pass 1!')
  await win.click('[data-signin-form] [data-submit]')
  await win.waitForSelector('[data-user-name]', { timeout: 10000 })
  const member = await win.evaluate(async () => ({
    status: await window.jsd.ai.status(),
    save: await window.jsd.ai.save({ model: 'claude-opus-5-5' }).then((r) => (r.ok ? 'allowed' : r.error), (e) => String(e.message)),
  }))
  await win.click('[data-nav="settings"]')
  const memberCard = await win.textContent('[data-ai-settings]')
  record('A14', 'Member: sees that AI is ready, no usage, no key or model controls; saving is refused', member.status.configured && !member.status.usage && member.save !== 'allowed'
    && (await win.locator('[data-ai-key]').count()) === 0 && /Ready/.test(memberCard), { save: member.save })
} finally {
  await app.close().catch(() => {})
}
const failed = results.filter((r) => r.verdict === 'FAIL').length
fs.writeFileSync(path.join(root, 'test', 'e2e-ai-results.json'), JSON.stringify({ at: new Date().toISOString(), results }, null, 2))
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
