// Windows: an icon in the notification area (by the clock). Closing the window
// keeps the app and its jobs running, as the Dock icon does on macOS; the icon
// opens the window again, and its menu quits the app.
import { Menu, Tray, nativeImage } from 'electron'

// The Growth Engine infinity mark (scripts/make-brand-assets.py).
import trayIcon from '../assets/tray.png?asset'

let tray: Tray | null = null
let told = false

export function createTray(open: () => void, quit: () => void): void {
  if (tray) return
  tray = new Tray(nativeImage.createFromPath(trayIcon).resize({ width: 16, height: 16, quality: 'best' }))
  tray.setToolTip('Growth Engine')
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open Growth Engine', click: open },
    { type: 'separator' },
    { label: 'Quit', click: quit },
  ]))
  tray.on('click', open)
}

export const hasTray = (): boolean => !!tray

// The first time the window is closed: say where the app went.
export function noteStillRunning(): void {
  if (!tray || told) return
  told = true
  tray.displayBalloon({ title: 'Growth Engine is still running', content: 'Searches and other jobs continue. Click the icon here to open it again; right-click it to quit.' })
}
