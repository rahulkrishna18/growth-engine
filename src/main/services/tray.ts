// Windows: an icon in the notification area (by the clock). Closing the window
// keeps the app and its jobs running, as the Dock icon does on macOS; the icon
// opens the window again, and its menu quits the app.
import { Menu, Tray, nativeImage } from 'electron'

// 32x32 PNG: the app's "J" on indigo.
const ICON = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAACAAAAAgCAYAAABzenr0AAAAc0lEQVR4nO3XOwoAIQxFUVdn6/4X4Dq0ExSRJJgP+gKWM/cUaZLSMiXXpvnWnmn8iLCKbxHW8QnhFR8IACQfUQYA0x0AAAAAAHgbQPn5fwDKXN0BrThrCTXiLAAFwY2zASeEJC4C3H7+h0mI0yzEcep1nnc8xl/oWCsJkwAAAABJRU5ErkJggg=='

let tray: Tray | null = null
let told = false

export function createTray(open: () => void, quit: () => void): void {
  if (tray) return
  tray = new Tray(nativeImage.createFromDataURL(ICON))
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
