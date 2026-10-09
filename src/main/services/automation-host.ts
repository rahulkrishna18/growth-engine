// Starts and talks to the automation host (src/main/host.ts). From the POC's
// src/main.js (startHost, hostSend, hostRequest, stopHost, hostExecutable).
//
// Sessions: the user signs in in this process (accounts.ts); the cookies are
// then copied to the host, which keeps its own copy for the jobs, and its
// refreshed cookies are copied back before the next sign-in.
import { app } from 'electron'
import type { Cookie } from 'electron'
import { execFile, spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { PLATFORMS } from '@shared/types'
import { loadElectronMode } from '../reused'
import { log, logError } from './logger'

interface Pending { resolve(value: unknown): void; reject(error: Error): void }
interface Host { child: ChildProcess | null; ready: Promise<void>; pending: Map<number, Pending> }

const hostUserData = (): string => join(app.getPath('userData'), 'automation-host')
let host: Host | null = null
let seq = 0

// macOS: run the host from a copy of the app bundle marked LSUIElement
// (background-only), so it never gets a Dock icon, not even for a moment.
// APFS clone (cp -c): no extra disk space. Built once per app version.
// Interim, as in the POC: a Developer ID signed build should ship this helper
// bundle prebuilt and signed instead (README, Distribution).
async function hostExecutable(): Promise<string> {
  const src = resolve(process.execPath, '..', '..', '..')
  if (process.platform !== 'darwin' || !src.endsWith('.app')) return process.execPath
  const dir = join(app.getPath('userData'), 'automation-host-app')
  const bundle = join(dir, 'Growth Engine Automation.app')
  const exe = join(bundle, 'Contents', 'MacOS', basename(process.execPath))
  const marker = join(dir, 'built-from')
  const want = `${app.getVersion()} ${process.versions.electron} ${src}`
  try { if (existsSync(exe) && readFileSync(marker, 'utf8') === want) return exe } catch { /* rebuild */ }
  const run = (file: string, args: string[]): Promise<void> => new Promise((ok, fail) => execFile(file, args, (e) => (e ? fail(e) : ok())))
  try {
    rmSync(dir, { recursive: true, force: true })
    mkdirSync(dir, { recursive: true })
    await run('/bin/cp', ['-cR', src, bundle]).catch(() => run('/bin/cp', ['-R', src, bundle]))
    const plist = join(bundle, 'Contents', 'Info.plist')
    await run('/usr/libexec/PlistBuddy', ['-c', 'Add :LSUIElement bool true', plist]).catch(() => run('/usr/libexec/PlistBuddy', ['-c', 'Set :LSUIElement true', plist]))
    await run('/usr/bin/codesign', ['--force', '--deep', '-s', '-', bundle])
    writeFileSync(marker, want)
    return exe
  } catch (e) {
    logError(`[automation host] could not prepare the background-only bundle (${(e as Error).message}); using the app directly, which can show a Dock icon for a moment.`)
    return process.execPath
  }
}

export function startHost(): Promise<void> {
  if (host) return host.ready
  const pending = new Map<number, Pending>()
  const ready = (async () => {
    const exe = await hostExecutable()
    const env: NodeJS.ProcessEnv = { ...process.env, JSD_AUTOMATION_HOST: '1', JSD_HOST_USER_DATA: hostUserData() }
    delete env.ELECTRON_RUN_AS_NODE
    const child = spawn(exe, [app.getAppPath()], { env, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] })
    host!.child = child
    child.stderr?.on('data', (d) => { const t = String(d).trim(); if (t && !/DevTools listening/.test(t)) logError(`[automation host] ${t}`) })
    child.on('message', (m: { type?: string; id: number; ok: boolean; value: unknown; error: string }) => {
      if (m && m.type === 'host-res') {
        const p = pending.get(m.id)
        if (p) { pending.delete(m.id); if (m.ok) p.resolve(m.value); else p.reject(new Error(m.error)) }
      }
    })
    child.on('exit', () => {
      for (const p of pending.values()) p.reject(new Error('The automation host stopped.'))
      pending.clear()
      if (host && host.child === child) host = null
    })
    await new Promise<void>((ok, fail) => {
      child.on('message', (m: { type?: string }) => { if (m && m.type === 'host-ready') ok() })
      child.once('exit', (code) => fail(new Error(`The automation host exited (code ${code}).`)))
    })
    log(`[automation host] ready (pid ${child.pid}, background only)`)
    // First start: the host takes over sessions already signed in here.
    const electronMode = loadElectronMode()
    for (const platform of PLATFORMS) {
      const [mine, its] = await Promise.all([electronMode.exportRaw(platform), hostSend<Cookie[]>('exportCookies', { platform })])
      if (mine.length && !its.length) await hostSend('replaceCookies', { platform, cookies: mine })
    }
  })()
  host = { child: null, ready, pending }
  ready.catch((e: Error) => { logError(`[automation host] ${e.message}`); host = null })
  return ready
}

function hostSend<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  return new Promise((ok, fail) => {
    if (!host || !host.child) { fail(new Error('The automation host is not running.')); return }
    const id = ++seq
    host.pending.set(id, { resolve: ok as (v: unknown) => void, reject: fail })
    host.child.send({ type: 'host-req', id, op, args })
  })
}
export async function hostRequest<T = unknown>(op: string, args: Record<string, unknown> = {}): Promise<T> {
  await startHost()
  return hostSend<T>(op, args)
}
// For cleanup only: never starts the host.
export function hostSendIfRunning(op: string, args: Record<string, unknown> = {}): void {
  if (host && host.child) hostSend(op, args).catch(() => {})
}

export async function stopHost(): Promise<void> {
  if (!host) return
  const { child } = host
  if (!child) { host = null; return }
  await new Promise<void>((done) => {
    const timer = setTimeout(() => { try { child.kill('SIGKILL') } catch { /* gone */ } done() }, 5000)
    child.once('exit', () => { clearTimeout(timer); done() })
    hostSend('quit').catch(() => { try { child.kill('SIGTERM') } catch { /* gone */ } })
  })
  host = null
}
