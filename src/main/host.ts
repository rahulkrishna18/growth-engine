// Automation host: a second, background Electron process that owns the hidden
// windows the automation drives. From the POC's src/automation-host.js.
//
// Why a separate process: driving pages needs Chromium's remote debugging,
// and while it is on, every window of that process reports itself as
// automated (navigator.webdriver = true). The app the user sees (UI and
// sign-in windows) therefore never switches it on; only this process does.
// Its pages keep reporting webdriver = true; nothing is hidden or changed.
//
// It runs with no Dock icon and no visible windows (on macOS from a copy of
// the app bundle marked LSUIElement, prepared by the main process), keeps its
// own sessions (persist:jg-<platform>) and gets the user's sign-in from the
// app as cookies. It quits when the app goes away.
import { app } from 'electron'
import type { Cookie } from 'electron'
import type { Platform } from '@shared/types'
import { loadElectronMode } from './reused'

interface HostRequest { type: 'host-req'; id: number; op: string; args: Record<string, unknown> }

export function runHost(): void {
  // Leave the Dock as early as possible (also when not started from the
  // background-only bundle).
  if (process.platform === 'darwin' && app.setActivationPolicy) app.setActivationPolicy('accessory')
  app.setPath('userData', String(process.env.JSD_HOST_USER_DATA))
  const electronMode = loadElectronMode()
  electronMode.enableCdp(app)
  app.on('window-all-closed', () => {}) // hidden windows come and go; keep running
  process.on('disconnect', () => app.quit()) // the app quit or crashed

  async function hostOp(op: string, args: Record<string, unknown>): Promise<unknown> {
    const platform = args.platform as Platform
    switch (op) {
      case 'handle': return electronMode.handle(app, Number(args.owner), platform, String(args.op), args.args)
      case 'exportCookies': return electronMode.exportRaw(platform)
      case 'replaceCookies': return electronMode.importRaw(platform, args.cookies as Cookie[])
      case 'clearSession': return electronMode.clearSession(platform)
      case 'closeWindowsOf': electronMode.closeWindowsOf(Number(args.owner)); return {}
      case 'info': return { windows: electronMode.hiddenWindowCount(), pid: process.pid }
      case 'quit': setTimeout(() => app.quit(), 50); return {}
      default: throw new Error(`Unknown host operation ${op}`)
    }
  }

  app.whenReady().then(() => {
    process.on('message', (m: HostRequest) => {
      if (!m || m.type !== 'host-req') return
      hostOp(m.op, m.args || {})
        .then((value) => process.send?.({ type: 'host-res', id: m.id, ok: true, value }))
        .catch((e: unknown) => process.send?.({ type: 'host-res', id: m.id, ok: false, error: String((e as Error)?.message || e) }))
    })
    process.send?.({ type: 'host-ready', pid: process.pid })
  })
}
