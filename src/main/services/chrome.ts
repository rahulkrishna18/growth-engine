// Google Chrome, used only for Reddit post drafts: found by its bundle ID,
// started the ordinary way (no Playwright, no automation flag, no remote
// debugging) with the app's own Chrome profile, and quit like Cmd+Q.
// The launch and quit code is the POC's (src/main.js normalLogin:start/finish).
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const BUNDLE_ID = 'com.google.Chrome'
const DEFAULT_APP = '/Applications/Google Chrome.app'
const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => execFile(file, args, (e, out) => resolve(e ? '' : String(out).trim())))

// JSD_CHROME_PATH (tests, unusual setups), then wherever macOS has Chrome
// registered (NSWorkspace, no dialogs if it is missing), then /Applications.
export async function locateChrome(): Promise<string | null> {
  const override = process.env.JSD_CHROME_PATH
  if (override) return existsSync(override) ? override : null
  const registered = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
    `ObjC.import('AppKit'); var u = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier('${BUNDLE_ID}'); u ? u.path.js : ''`])
  for (const appPath of [registered, DEFAULT_APP].filter(Boolean)) {
    const exe = join(appPath, 'Contents', 'MacOS', 'Google Chrome')
    if (existsSync(exe)) return exe
  }
  return null
}

export function launchChrome(exe: string, profileDir: string, url: string): ChildProcess {
  return spawn(exe, [`--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', url], { stdio: 'ignore' })
}

// Quit exactly this Chrome the normal macOS way (like Cmd+Q on it), so it
// writes its session and history to disk. A SIGTERM ends Chrome before that.
export async function quitChrome(child: ChildProcess, graceMs = 15000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
    `ObjC.import('AppKit'); var a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(child.pid)}); if (a) { a.terminate; } 'ok'`], () => {})
  const quit = await Promise.race([exited.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), graceMs))])
  if (!quit) {
    try { child.kill('SIGTERM') } catch { /* gone */ }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
    try { child.kill('SIGKILL') } catch { /* gone */ }
  }
}

// Reddit sends the browser to /r/<subreddit>/?created=t3_<id> once it has
// created a post. Read those visits from the profile's History, read-only,
// newer than `sinceMs`. Chrome writes visits with a delay of a few seconds,
// so this is a fast hint, never the final status (that comes from Reddit).
export interface CreatedVisit { thingId: string; subreddit: string; at: number }
const CHROME_EPOCH_OFFSET_US = 11_644_473_600_000_000n
export async function createdPostVisits(profileDir: string, sinceMs: number): Promise<CreatedVisit[]> {
  const db = join(profileDir, 'Default', 'History')
  if (!existsSync(db)) return []
  const since = (BigInt(Math.floor(sinceMs)) * 1000n + CHROME_EPOCH_OFFSET_US).toString()
  const out = await run('/usr/bin/sqlite3', ['-separator', '\t', `file:${db}?immutable=1`,
    `select u.url, v.visit_time from visits v join urls u on u.id = v.url where v.visit_time > ${since} and u.url like '%created=t3_%' order by v.visit_time;`])
  const visits: CreatedVisit[] = []
  for (const line of out.split('\n').filter(Boolean)) {
    const [url, time] = line.split('\t')
    const id = /[?&]created=(t3_[a-z0-9]+)/i.exec(url)
    if (!id) continue
    const sub = /reddit\.com\/r\/([A-Za-z0-9_]+)/i.exec(url)
    visits.push({ thingId: id[1].toLowerCase(), subreddit: sub ? sub[1] : '', at: Number((BigInt(time) - CHROME_EPOCH_OFFSET_US) / 1000n) })
  }
  return visits
}
