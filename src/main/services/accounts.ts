// Connected accounts: status, sign-in and sign-out, one persistent Electron
// session per platform (partition persist:jg-<platform>).
//
// Sign-in is the POC's Electron sign-in (src/main.js electronLogin:start):
// a visible window of this app (no remote debugging, so not marked as
// automated) with the platform's session. It closes by itself once the
// sign-in is confirmed (electron-mode.js openLoginWindow). The session is
// then handed to the automation host.
import { EventEmitter } from 'node:events'
import type { BrowserWindow, Cookie } from 'electron'
import { PLATFORMS, PLATFORM_LABEL, type AccountState, type Platform, type Result, type SignInEvent } from '@shared/types'
import { loadElectronMode } from '../reused'
import { db } from '../db'
import { loadAccounts, saveAccount } from '../db/repos/accounts'
import { hostRequest } from './automation-host'
import { jobQueue } from './job-queue'
import { log, logError } from './logger'

const REFRESH_EVERY_MS = 30 * 60 * 1000

class Accounts extends EventEmitter {
  private states: Record<Platform, AccountState>
  private signIn: { platform: Platform; window: BrowserWindow } | null = null
  private timer: NodeJS.Timeout | null = null

  constructor() {
    super()
    const saved = loadAccounts(db())
    this.states = Object.fromEntries(PLATFORMS.map((p) => [p, {
      platform: p, state: saved[p]?.state === 'connected' ? 'connected' : saved[p]?.state || 'unknown',
      checkedAt: saved[p]?.checkedAt, detail: saved[p]?.detail, signingIn: false,
    }])) as Record<Platform, AccountState>
  }

  list(): AccountState[] { return PLATFORMS.map((p) => ({ ...this.states[p] })) }

  startPeriodicRefresh(): void {
    this.refresh()
    this.timer = setInterval(() => this.refresh(), REFRESH_EVERY_MS)
  }
  stop(): void { if (this.timer) clearInterval(this.timer) }

  async refresh(platforms: Platform[] = [...PLATFORMS]): Promise<void> {
    await Promise.all(platforms.map(async (platform) => {
      if (this.states[platform].signingIn) return
      this.update(platform, { state: 'checking' })
      const r = await jobQueue().enqueue<{ connected: boolean | 'blocked' }>({ kind: 'status', platform, background: true })
      if (!r.ok) { this.update(platform, { state: 'error', detail: r.error, checkedAt: Date.now() }); return }
      const c = r.value.connected
      this.update(platform, {
        state: c === true ? 'connected' : c === 'blocked' ? 'blocked' : 'disconnected',
        detail: c === 'blocked' ? `${PLATFORM_LABEL[platform]} rejected the app's browser.` : undefined,
        checkedAt: Date.now(),
      })
    }))
  }

  async startSignIn(platform: Platform): Promise<Result> {
    if (this.signIn) return { ok: false, error: `Finish signing in to ${PLATFORM_LABEL[this.signIn.platform]} first.` }
    const electronMode = loadElectronMode()
    jobQueue().pause(platform, true)
    try {
      // Start from the session the automation host has now (it may have refreshed it).
      await electronMode.importRaw(platform, await hostRequest<Cookie[]>('exportCookies', { platform }))
    } catch (e) {
      jobQueue().pause(platform, false)
      return { ok: false, error: `Could not prepare the sign-in: ${(e as Error).message}` }
    }
    const window = electronMode.openLoginWindow(platform, {
      onDetected: (info) => this.emitSignIn({ platform, phase: 'detected', already: info.already }),
      onClosed: async () => {
        // Hand the signed-in session to the automation host, then resume.
        try {
          const r = await hostRequest<{ added: number }>('replaceCookies', { platform, cookies: await electronMode.exportRaw(platform) })
          log(`[sign-in] ${PLATFORM_LABEL[platform]} session handed to the automation host (${r.added} cookies).`)
        } catch (e) { logError(`[sign-in] could not hand the ${PLATFORM_LABEL[platform]} session to the automation host: ${(e as Error).message}`) }
        this.signIn = null
        jobQueue().pause(platform, false)
        this.update(platform, { signingIn: false })
        this.emitSignIn({ platform, phase: 'closed' })
        this.refresh([platform])
      },
    })
    this.signIn = { platform, window }
    this.update(platform, { signingIn: true })
    this.emitSignIn({ platform, phase: 'opened' })
    log(`[sign-in] Opened a sign-in window for ${PLATFORM_LABEL[platform]}.`)
    return { ok: true, value: undefined }
  }

  // "Done" / cancel: close the sign-in window. A page's "leave site?" handler
  // can block close(): the session is already saved, so close it anyway after 3 s.
  async finishSignIn(): Promise<void> {
    const w = this.signIn?.window
    if (!w || w.isDestroyed()) return
    const closed = new Promise<void>((done) => w.once('closed', () => done()))
    w.close()
    if (await Promise.race([closed.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 3000))]) === false && !w.isDestroyed()) w.destroy()
    await closed
  }

  // Sign out: the platform's session is its own, so all of its data goes, in
  // this app and in the automation host.
  async signOut(platform: Platform): Promise<Result<{ removed: number }>> {
    if (this.signIn?.platform === platform) return { ok: false, error: 'Close the sign-in window first.' }
    try {
      const mine = await loadElectronMode().clearSession(platform)
      const its = await hostRequest<number>('clearSession', { platform })
      this.update(platform, { state: 'disconnected', detail: undefined, checkedAt: Date.now() })
      log(`[sign-out] ${PLATFORM_LABEL[platform]} session removed.`)
      return { ok: true, value: { removed: Math.max(mine, its) } }
    } catch (e) {
      return { ok: false, error: (e as Error).message }
    }
  }

  private update(platform: Platform, patch: Partial<AccountState>): void {
    this.states[platform] = { ...this.states[platform], ...patch }
    const { state, checkedAt, detail } = this.states[platform]
    try { saveAccount(db(), platform, { state, checkedAt, detail }) } catch (e) { logError(`Could not save ${PLATFORM_LABEL[platform]} account state: ${(e as Error).message}`) }
    this.emit('accounts', this.list())
  }
  private emitSignIn(event: SignInEvent): void { this.emit('signIn', event) }
}

let instance: Accounts | null = null
export function accounts(): Accounts {
  if (!instance) instance = new Accounts()
  return instance
}
