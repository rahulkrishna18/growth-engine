// Runs electron-vite (dev / preview) without ELECTRON_RUN_AS_NODE, which some
// terminals set and which would start Electron as plain Node. Works on macOS
// and Windows (the shell's `env -u` does not exist on Windows).
import { execFileSync, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'

// macOS shows the app bundle's name in the menu bar. In development that bundle
// is node_modules' Electron.app, so name it Growth Engine there. The installed app
// shows productName: renaming its bundle would stop it finding its helper apps
// (electron-builder.yml). Only the menu-bar name changes; the data folder
// still follows app.setName in src/main/index.ts.
if (process.platform === 'darwin') {
  try {
    const plist = join(dirname(createRequire(import.meta.url).resolve('electron')), 'dist', 'Electron.app', 'Contents', 'Info.plist')
    if (existsSync(plist)) execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Set :CFBundleName Growth Engine', plist])
  } catch { /* the menu bar keeps saying Electron; nothing else depends on it */ }
}

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn('electron-vite', process.argv.slice(2), { stdio: 'inherit', env, shell: process.platform === 'win32' })
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 0))
