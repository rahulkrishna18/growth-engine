// Loads the reused POC JavaScript in automation/ (not bundled, see
// automation/SOURCE.md) and gives it types.
import { app } from 'electron'
import type { BrowserWindow, Cookie } from 'electron'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Platform } from '@shared/types'

// automation/ ships unpacked (electron-builder asarUnpack), so a utilityProcess
// can run it and Playwright can read its own files.
export function automationDir(): string {
  return join(app.getAppPath(), 'automation').replace(/app\.asar(?=[/\\]|$)/, 'app.asar.unpacked')
}

// automation/electron/electron-mode.js, unchanged from the POC.
export interface ElectronMode {
  enableCdp(app: Electron.App): void
  isCdpEnabled(): boolean
  handle(app: Electron.App, owner: number, platform: Platform, op: string, args?: unknown): Promise<unknown>
  closeWindowsOf(owner: number): void
  openLoginWindow(platform: Platform, callbacks: {
    onDetected(info: { autoClose: boolean; already: boolean }): void
    onClosed(): void
  }): BrowserWindow
  clearSession(platform: Platform): Promise<number>
  exportRaw(platform: Platform): Promise<Cookie[]>
  importRaw(platform: Platform, cookies: Cookie[]): Promise<{ added: number; of: number }>
  hiddenWindowCount(): number
}

let electronMode: ElectronMode | null = null
export function loadElectronMode(): ElectronMode {
  if (!electronMode) electronMode = createRequire(__filename)(join(automationDir(), 'electron', 'electron-mode.js')) as ElectronMode
  return electronMode
}

// automation/vendor/relevance.js, unchanged (the keyword filter discovery uses).
export interface Relevance { containsKeyword(text: string, keyword: string): boolean; normalizeText(text: string): string }
let relevance: Relevance | null = null
export function loadRelevance(): Relevance {
  if (!relevance) relevance = createRequire(__filename)(join(automationDir(), 'vendor', 'relevance.js')) as Relevance
  return relevance
}
