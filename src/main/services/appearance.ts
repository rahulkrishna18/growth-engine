// Light / dark mode. nativeTheme.themeSource sets what the app's pages see as
// prefers-color-scheme (the UI's Tailwind dark: styles follow it) and the
// appearance of native dialogs and menus. The choice is saved in the
// database's settings table (key 'theme').
import { BrowserWindow, nativeTheme } from 'electron'
import { THEMES, type ThemeSource } from '@shared/types'
import { db } from '../db'
import { getSetting, setSetting } from '../db/repos/settings'

// The window's own background (seen before the page paints), matching the
// UI's zinc-50 / zinc-950 page colour.
export const windowBackground = (): string => (nativeTheme.shouldUseDarkColors ? '#09090b' : '#fafafa')

export function applySavedTheme(): void {
  const saved = getSetting<ThemeSource>(db(), 'theme', 'system')
  nativeTheme.themeSource = THEMES.includes(saved) ? saved : 'system'
}

export function getTheme(): ThemeSource { return nativeTheme.themeSource }

export function setTheme(theme: ThemeSource): ThemeSource {
  if (!THEMES.includes(theme)) return getTheme()
  nativeTheme.themeSource = theme
  setSetting(db(), 'theme', theme)
  for (const win of BrowserWindow.getAllWindows()) win.setBackgroundColor(windowBackground())
  return theme
}
