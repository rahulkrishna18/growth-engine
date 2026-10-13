// Google Chrome, used only for Reddit post drafts: found where the system has
// it registered, started the ordinary way (no Playwright, no automation flag,
// no remote debugging) with the app's own Chrome profile, and quit the way a
// person would (Cmd+Q on macOS, closing its windows on Windows).
// The launch and quit code is the POC's (src/main.js normalLogin:start/finish).
import Database from 'better-sqlite3'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { copyFileSync, existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const BUNDLE_ID = 'com.google.Chrome'
const DEFAULT_APP = '/Applications/Google Chrome.app'
const windows = process.platform === 'win32'
const run = (file: string, args: string[]): Promise<string> =>
  new Promise((resolve) => execFile(file, args, { windowsHide: true }, (e, out) => resolve(e ? '' : String(out).trim())))

// JSD_CHROME_PATH (tests, unusual setups), then wherever the system has
// Chrome registered, then its usual install folders.
export async function locateChrome(): Promise<string | null> {
  const override = process.env.JSD_CHROME_PATH
  if (override) return existsSync(override) ? override : null
  return windows ? locateChromeWindows() : locateChromeMac()
}

// macOS: NSWorkspace (no dialogs if it is missing), then /Applications.
async function locateChromeMac(): Promise<string | null> {
  const registered = await run('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
    `ObjC.import('AppKit'); var u = $.NSWorkspace.sharedWorkspace.URLForApplicationWithBundleIdentifier('${BUNDLE_ID}'); u ? u.path.js : ''`])
  for (const appPath of [registered, DEFAULT_APP].filter(Boolean)) {
    const exe = join(appPath, 'Contents', 'MacOS', 'Google Chrome')
    if (existsSync(exe)) return exe
  }
  return null
}

// Windows: the "App Paths" registration (per user, then per machine), then
// the per-user and per-machine install folders.
async function locateChromeWindows(): Promise<string | null> {
  const registered: string[] = []
  for (const hive of ['HKCU', 'HKLM']) {
    const out = await run('reg', ['query', `${hive}\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\chrome.exe`, '/ve'])
    const m = /REG_(?:EXPAND_)?SZ\s+(.+\.exe)/i.exec(out)
    if (m) registered.push(m[1].trim().replace(/^"|"$/g, ''))
  }
  const folders = [process.env.LOCALAPPDATA, process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)']]
    .filter((dir): dir is string => !!dir).map((dir) => join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'))
  for (const exe of [...registered, ...folders]) if (existsSync(exe)) return exe
  return null
}

export function launchChrome(exe: string, profileDir: string, url: string): ChildProcess {
  return spawn(exe, [`--user-data-dir=${profileDir}`, '--no-first-run', '--no-default-browser-check', url], { stdio: 'ignore' })
}

// Quit exactly this Chrome the normal way, so it writes its session and
// history to disk (a hard kill ends Chrome before that): on macOS like Cmd+Q
// on it, on Windows by asking its windows to close (taskkill without /F).
export async function quitChrome(child: ChildProcess, graceMs = 15000): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null) return
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  if (windows) execFile('taskkill', ['/PID', String(child.pid), '/T'], { windowsHide: true }, () => {})
  else execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e',
    `ObjC.import('AppKit'); var a = $.NSRunningApplication.runningApplicationWithProcessIdentifier(${Number(child.pid)}); if (a) { a.terminate; } 'ok'`], () => {})
  const quit = await Promise.race([exited.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), graceMs))])
  if (!quit) {
    try { child.kill('SIGTERM') } catch { /* gone */ }
    await Promise.race([exited, new Promise((r) => setTimeout(r, 5000))])
    try { child.kill('SIGKILL') } catch { /* gone */ }
  }
}

// Reddit sends the browser to /r/<subreddit>/?created=t3_<id> once it has
// created a post. Read those visits from the profile's History, newer than
// `sinceMs`. Chrome keeps History open and locked while it runs (on Windows
// other programs cannot read it in place), so a copy is read, with its
// journal so the copy is consistent. Chrome writes visits with a delay of a
// few seconds, so this is a fast hint, never the final status (that comes
// from Reddit).
export interface CreatedVisit { thingId: string; subreddit: string; at: number }
const CHROME_EPOCH_OFFSET_US = 11_644_473_600_000_000n
export async function createdPostVisits(profileDir: string, sinceMs: number): Promise<CreatedVisit[]> {
  const history = join(profileDir, 'Default', 'History')
  if (!existsSync(history)) return []
  const since = BigInt(Math.floor(sinceMs)) * 1000n + CHROME_EPOCH_OFFSET_US
  const dir = mkdtempSync(join(tmpdir(), 'jsd-chrome-history-'))
  let rows: { url: string; visit_time: bigint }[] = []
  try {
    const copy = join(dir, 'History')
    copyFileSync(history, copy)
    for (const suffix of ['-journal', '-wal']) if (existsSync(history + suffix)) copyFileSync(history + suffix, copy + suffix)
    const db = new Database(copy, { fileMustExist: true })
    try {
      rows = db.prepare(`select u.url, v.visit_time from visits v join urls u on u.id = v.url
        where v.visit_time > ? and u.url like '%created=t3_%' order by v.visit_time`).safeIntegers(true).all(since) as typeof rows
    } finally { db.close() }
  } catch {
    return [] // locked or mid-write: the next check (or Reddit itself) finds it
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
  const visits: CreatedVisit[] = []
  for (const { url, visit_time: time } of rows) {
    const id = /[?&]created=(t3_[a-z0-9]+)/i.exec(url)
    if (!id) continue
    const sub = /reddit\.com\/r\/([A-Za-z0-9_]+)/i.exec(url)
    visits.push({ thingId: id[1].toLowerCase(), subreddit: sub ? sub[1] : '', at: Number((BigInt(time) - CHROME_EPOCH_OFFSET_US) / 1000n) })
  }
  return visits
}
