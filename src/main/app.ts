// The app: window, lifecycle, background running.
import { app, BrowserWindow, dialog, powerSaveBlocker, shell } from 'electron'
import { join } from 'node:path'
import { closeDatabase, initDatabase } from './db'
import { registerIpc } from './ipc'
import { accounts } from './services/accounts'
import { applySavedTheme, windowBackground } from './services/appearance'
import { loadDevEnv } from './services/ai/config'
import { restoreSession } from './services/auth'
import { startRecording } from './services/records'
import { startHost, stopHost } from './services/automation-host'
import { jobQueue } from './services/job-queue'
import { log, logError } from './services/logger'
import { redditPosts } from './services/reddit-posts'
import { stopWorkers } from './services/workers'
import { createTray, hasTray, noteStillRunning } from './services/tray'
// The app icon (infinity mark). Packaged apps take theirs from build/icon.icns
// and build/icon.ico; this one is for `npm run dev`, where Electron's own shows.
import appIcon from '../../build/icon.png?asset'

let win: BrowserWindow | null = null
let quitting = false
const mac = process.platform === 'darwin'
const windows = process.platform === 'win32'

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280, height: 840, minWidth: 980, minHeight: 640,
    title: 'Growth Engine',
    // macOS: content up to the top, with the window buttons inset. Windows:
    // the standard frame and buttons, without the menu bar.
    ...(mac ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 16, y: 18 } } : { autoHideMenuBar: true }),
    ...(!mac && !app.isPackaged ? { icon: appIcon } : {}),
    backgroundColor: windowBackground(), show: false,
    webPreferences: { preload: join(__dirname, '../preload/index.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  win.once('ready-to-show', () => win?.show())
  // The UI never navigates or opens windows; links go to the user's browser.
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) shell.openExternal(url); return { action: 'deny' } })
  win.webContents.on('will-navigate', (event, url) => { if (url !== win?.webContents.getURL()) event.preventDefault() })
  watchRenderer(win)
  load(win)
  win.on('closed', () => { win = null; if (!quitting) noteStillRunning() })
}
function load(w: BrowserWindow): void {
  if (process.env.ELECTRON_RENDERER_URL) w.loadURL(process.env.ELECTRON_RENDERER_URL)
  else w.loadFile(join(__dirname, '../renderer/index.html'))
}

// The window's errors go to the app log. If its page crashes, it is loaded
// again (at most 3 times in 5 minutes, so a page that keeps crashing cannot
// loop); jobs and data live in this process and are not affected.
function watchRenderer(w: BrowserWindow): void {
  const crashes: number[] = []
  w.webContents.on('console-message', (details) => {
    if (details.level === 'error') logError(`[window] ${details.message.slice(0, 2000)}`)
  })
  w.webContents.on('render-process-gone', (_e, details) => {
    logError(`[window] page process gone: ${details.reason} (exit code ${details.exitCode})`)
    if (details.reason === 'clean-exit' || quitting || w.isDestroyed()) return
    const now = Date.now()
    crashes.push(now)
    while (crashes.length && now - crashes[0] > 5 * 60_000) crashes.shift()
    if (crashes.length <= 3) { log('[window] reloading the page'); load(w) }
    else dialog.showErrorBox('Growth Engine', 'The window keeps crashing. Your jobs and data are safe. Quit and reopen the app; if it happens again, send the app log to support (Settings → Logs).')
  })
  w.on('unresponsive', () => log('[window] not responding'))
  w.on('responsive', () => log('[window] responding again'))
}

// Keep the computer from suspending the app while jobs run (App Nap on macOS).
function keepAwakeWhileBusy(): void {
  let blocker: number | null = null
  jobQueue().on('job', () => {
    const busy = jobQueue().busy()
    if (busy && blocker === null) blocker = powerSaveBlocker.start('prevent-app-suspension')
    else if (!busy && blocker !== null) { powerSaveBlocker.stop(blocker); blocker = null }
  })
}

export function runApp(): void {
  if (!app.requestSingleInstanceLock()) { app.quit(); return }
  if (windows) app.setAppUserModelId('com.growthengine.app') // taskbar grouping and notifications
  // A mistake in one service must not take the app (and running jobs) down
  // silently: it is logged, and the app keeps going.
  process.on('uncaughtException', (e) => logError(`[main] uncaught: ${e.stack || e.message}`))
  process.on('unhandledRejection', (reason) => logError(`[main] unhandled promise rejection: ${reason instanceof Error ? reason.stack || reason.message : String(reason)}`))
  // Opening the app again shows its window (it may have been closed to the tray).
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus() } else createWindow() })

  app.whenReady().then(async () => {
    log(`Growth Engine ${app.getVersion()} (Electron ${process.versions.electron})`)
    loadDevEnv() // development only: AI key and model from .env
    // The database comes first: every service below reads from it.
    try {
      const r = await initDatabase(join(app.getPath('userData'), 'data'))
      log(`[database] ${r.file} (schema ${r.from} → ${r.to})${r.applied.length ? `; applied: ${r.applied.join('; ')}` : ''}${r.backup ? `; backup: ${r.backup}` : ''}`)
      for (const note of r.notes) log(`[database] ${note}`)
    } catch (e) {
      logError(`[database] could not open: ${(e as Error).message}`)
      dialog.showErrorBox('Growth Engine could not open its data', `${(e as Error).message}\n\nYour data has not been changed. The app will now quit.`)
      quitting = true
      app.quit()
      return
    }
    if (mac && !app.isPackaged) app.dock?.setIcon(appIcon)
    applySavedTheme()
    restoreSession() // "Keep me signed in" from last time, if still valid
    startRecording()
    registerIpc(() => win)
    createWindow()
    if (windows) createTray(() => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus() } else createWindow() }, () => app.quit())
    keepAwakeWhileBusy()
    redditPosts()
    startHost()
      .then(() => accounts().startPeriodicRefresh())
      .catch((e: Error) => logError(`[automation host] ${e.message}`))
  })

  // Closing the window keeps the app (and its jobs) running. macOS: the Dock
  // icon reopens it, Cmd+Q quits. Windows: the tray icon reopens it, its
  // menu quits. Elsewhere (no tray): closing the window quits.
  app.on('window-all-closed', () => { if (!mac && !hasTray()) app.quit() })
  app.on('activate', () => { if (!win) createWindow() })

  app.on('before-quit', async (event) => {
    if (quitting) return
    event.preventDefault()
    quitting = true
    accounts().stop()
    redditPosts().stop()
    await stopWorkers().catch(() => {})
    await stopHost().catch(() => {})
    closeDatabase() // last: jobs finishing during shutdown are still recorded
    app.quit()
  })
}
