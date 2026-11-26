// T18: the in-page readers of Reddit's classic pages, run in Electron on
// sample pages (test/fixtures): our profile pages (engagement.js
// readRedditProfilePage, classic and new layouts) and the search page with
// each post's own text (browser.js readRedditSearchPage). No network; nothing
// from Reddit is loaded.
import path from 'node:path'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import fs from 'node:fs'
import os from 'node:os'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const require = createRequire(path.join(root, 'package.json'))
const electron = require('electron')
const main = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jsd-rp-')), 'main.cjs')
fs.writeFileSync(main, `
const { app, BrowserWindow } = require('electron')
const { readRedditProfilePage, redditPostRemoved } = require(${JSON.stringify(path.join(root, 'automation', 'vendor', 'engagement.js'))})
const { readRedditSearchPage } = require(${JSON.stringify(path.join(root, 'automation', 'vendor', 'browser.js'))})
app.whenReady().then(async () => {
  const out = {}
  const w = new BrowserWindow({ show: false })
  for (const name of ['reddit-profile-old', 'reddit-profile-new']) {
    await w.loadFile(${JSON.stringify(path.join(root, 'test', 'fixtures'))} + '/' + name + '.html')
    out[name] = await w.webContents.executeJavaScript('(' + readRedditProfilePage.toString() + ')()')
  }
  await w.loadFile(${JSON.stringify(path.join(root, 'test', 'fixtures'))} + '/reddit-post-removed.html')
  out.removed = await w.webContents.executeJavaScript('(' + redditPostRemoved.toString() + ')()')
  await w.loadFile(${JSON.stringify(path.join(root, 'test', 'fixtures'))} + '/reddit-profile-old.html')
  out.notRemoved = await w.webContents.executeJavaScript('(' + redditPostRemoved.toString() + ')()')
  await w.loadFile(${JSON.stringify(path.join(root, 'test', 'fixtures'))} + '/reddit-search-old.html')
  out.search = await w.webContents.executeJavaScript('(' + readRedditSearchPage.toString() + ')()')
  process.stdout.write('RESULT ' + JSON.stringify(out) + '\\n')
  app.quit()
})
`)
const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const run = spawnSync(electron, [main], { env, encoding: 'utf8', timeout: 60000 })
const line = (run.stdout || '').split('\n').find((l) => l.startsWith('RESULT '))
if (!line) { console.log(run.stdout, run.stderr); process.exit(1) }
const out = JSON.parse(line.slice(7))
const results = []
const record = (id, name, pass, detail) => { results.push(pass); console.log(`${pass ? '✔' : '✘'} ${id} ${name}${detail !== undefined ? ` — ${JSON.stringify(detail)}` : ''}`) }
const old = out['reddit-profile-old']
record('RP1', 'Classic layout: comments with the score we see (of the three copies, the one matching our vote), text, link and time; a post with score and comment count; our user name',
  old.user === 'me' && old.items.length === 3
  && JSON.stringify(old.items[0]) === JSON.stringify({ id: 't1_19srl5wdx1igy', score: 4, comments: null, text: 'That tracks with what a lot of practitioners find in domain-specific extraction.', permalink: '/r/Ai4Privacy/comments/1xvk0d1/for_pii_detection/19srl5wdx1igy/', at: Date.parse('2026-11-17T09:30:00Z') })
  && old.items[1].text === '[removed]'
  && old.items[2].id === 't3_p1' && old.items[2].score === 12 && old.items[2].comments === 3 && old.items[2].text === 'My post', old.items)
const neu = out['reddit-profile-new']
record('RP2', 'New layout (fallback): a post and a comment with their scores', neu.items.length === 2
  && neu.items.some((i) => i.id === 't3_p2' && i.score === 7 && i.comments === 2 && i.text === 'Second post')
  && neu.items.some((i) => i.id === 't1_n1' && i.score === 5 && i.text === 'A comment in the new layout.' && i.permalink === '/r/x/comments/p9/t/n1/'), neu.items)
const search = out.search
const [self, link, hidden] = search.items
record('RS1', 'Search page: a text post with its whole text (paragraphs and list, though collapsed), author, subreddit, exact time, score and comments; subreddit results left out',
  search.items.length === 3 && self.title === 'Looking for a fast, open-source LLM under 5B for Markdown-to-JSON extraction'
  && self.body === "Hey everyone,\n\nI'm working on a document processing pipeline.\n\n• OCR: PaddleOCR served through vLLM.\n\n• JSON extraction: a 9B model through Ollama.\n\nHas anyone worked on a similar pipeline?"
  && self.fullText === true && self.author === 'Quiet-Recognition-91' && self.subreddit === 'Rag' && self.postedAt === '2026-11-17T16:40:00+00:00'
  && self.counts.likes === 2 && self.counts.replies === 7 && /\/r\/Rag\/comments\/1xyhf48\//.test(self.url), self)
record('RS2', 'A link post has no text of its own (title only, counts with thousands); text hidden by CSS is still read',
  link.body === '' && link.fullText === false && link.counts.likes === 1204 && link.counts.replies === 96
  && hidden.body === 'Which small model gives reliable JSON?' && hidden.fullText === true && hidden.counts.likes === 0 && hidden.counts.replies === null, { link, hidden })
const { removedText } = require(path.join(root, 'automation', 'vendor', 'engagement.js'))
record('RS3', 'A post removed by moderators is recognised from its page (its author still sees it on the profile); removed comment texts include "[ Removed by Reddit ]"',
  /removed by the moderators of r\/opensource/i.test(out.removed) && out.notRemoved === ''
  && ['[removed]', '[deleted]', '[ Removed by Reddit ]'].every(removedText) && !removedText('I removed the old model.'), { removed: out.removed, notRemoved: out.notRemoved })
const failed = results.filter((p) => !p).length
console.log(`\n${results.length - failed}/${results.length} passed`)
process.exit(failed ? 1 : 0)
