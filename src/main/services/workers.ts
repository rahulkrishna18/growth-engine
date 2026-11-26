// One automation worker per platform (each platform has its own Electron
// session), run as an Electron utilityProcess. From the POC's src/main.js
// (startWorker, send1, request), Electron mode only.
import { app, utilityProcess, type UtilityProcess } from 'electron'
import { join } from 'node:path'
import { PLATFORM_LABEL, type Platform } from '@shared/types'
import { automationDir } from '../reused'
import { hostRequest, hostSendIfRunning } from './automation-host'
import { log, logError } from './logger'

export interface WorkerResponse<T = unknown> {
  ok: boolean
  value?: T
  error?: string
  code?: string
  submissionPhase?: string
  ms?: number
}
interface WorkerMessage {
  type: 'log' | 'ready' | 'response' | 'electron-req'
  id: number
  level?: 'log' | 'warn' | 'error'
  text?: string
  op?: string
  args?: unknown
  ok?: boolean
  value?: unknown
  error?: string
  code?: string
  submissionPhase?: string
  ms?: number
}

const workers = new Map<Platform, UtilityProcess>()
const pending = new Map<number, { platform: Platform; resolve(r: WorkerResponse): void }>()
let seq = 0

function startWorker(platform: Platform): UtilityProcess {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    JG_ELECTRON_PLATFORM: platform,
    // browser.js saves sessions to this file, but with Electron sessions its
    // storageState() call writes nothing (electron-adapter.js); the session
    // lives in the platform's Electron partition.
    SOCIAL_SESSION_STATE: join(app.getPath('userData'), `session-unused-${platform}.json`),
    // LinkedIn discovery stays hidden like all automation; a developer can still
    // watch it by starting the app with JSD_SHOW_LINKEDIN_DISCOVERY=1.
    JSD_SHOW_LINKEDIN_DISCOVERY: process.env.JSD_SHOW_LINKEDIN_DISCOVERY === '1' ? '1' : '0',
  }
  delete env.ELECTRON_RUN_AS_NODE
  const child = utilityProcess.fork(join(automationDir(), 'worker', 'index.js'), [], {
    env, stdio: 'pipe', serviceName: `Growth Engine ${PLATFORM_LABEL[platform]} worker`,
  })
  const tag = `[${platform}]`
  child.stdout?.on('data', () => {})
  child.stderr?.on('data', (d) => { const t = String(d).trim(); if (t) logError(`${tag} ${t}`) })
  child.on('message', (msg: WorkerMessage) => {
    if (msg.type === 'log') log(`${tag} ${msg.text}`, msg.level)
    else if (msg.type === 'ready') log(`${tag} worker ready`)
    else if (msg.type === 'electron-req') {
      hostRequest('handle', { owner: child.pid ?? 0, platform, op: msg.op, args: msg.args })
        .then((value) => child.postMessage({ type: 'electron-res', id: msg.id, ok: true, value }))
        .catch((e: Error) => child.postMessage({ type: 'electron-res', id: msg.id, ok: false, error: String(e?.message || e) }))
    } else if (msg.type === 'response') {
      const p = pending.get(msg.id)
      if (p) { pending.delete(msg.id); p.resolve({ ok: !!msg.ok, value: msg.value, error: msg.error, code: msg.code, submissionPhase: msg.submissionPhase, ms: msg.ms }) }
    }
  })
  const pid = (): number => child.pid ?? 0
  let lastPid = 0
  child.on('spawn', () => { lastPid = pid() })
  child.on('exit', (code) => {
    if (workers.get(platform) === child) workers.delete(platform)
    if (lastPid) hostSendIfRunning('closeWindowsOf', { owner: lastPid })
    for (const [id, p] of pending) {
      if (p.platform === platform) { pending.delete(id); p.resolve({ ok: false, error: `The ${PLATFORM_LABEL[platform]} worker stopped (code ${code}).`, code: 'WORKER_STOPPED' }) }
    }
  })
  workers.set(platform, child)
  return child
}

export function workerRequest<T = unknown>(platform: Platform, cmd: string, args: Record<string, unknown> = {}): Promise<WorkerResponse<T>> {
  const child = workers.get(platform) || startWorker(platform)
  const id = ++seq
  return new Promise((resolve) => {
    pending.set(id, { platform, resolve: resolve as (r: WorkerResponse) => void })
    child.postMessage({ type: 'request', id, cmd, args })
  })
}

export async function stopWorkers(): Promise<void> {
  await Promise.all([...workers.entries()].map(([platform, child]) => new Promise<void>((done) => {
    workers.delete(platform)
    const timer = setTimeout(() => { child.kill(); done() }, 10000)
    child.once('exit', () => { clearTimeout(timer); done() })
    try { child.postMessage({ type: 'request', cmd: 'shutdown' }) } catch { clearTimeout(timer); done() }
  })))
}
