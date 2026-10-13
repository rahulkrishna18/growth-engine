// Runs electron-vite (dev / preview) without ELECTRON_RUN_AS_NODE, which some
// terminals set and which would start Electron as plain Node. Works on macOS
// and Windows (the shell's `env -u` does not exist on Windows).
import { spawn } from 'node:child_process'

const env = { ...process.env }
delete env.ELECTRON_RUN_AS_NODE
const child = spawn('electron-vite', process.argv.slice(2), { stdio: 'inherit', env, shell: process.platform === 'win32' })
child.on('exit', (code, signal) => process.exit(signal ? 1 : code ?? 0))
