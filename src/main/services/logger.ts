// App log: a ring buffer for the UI plus a file in <userData>/logs.
import { app } from 'electron'
import { appendFile, mkdirSync, renameSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { LogLine } from '@shared/types'

const MAX_LINES = 1000
const MAX_FILE_BYTES = 5 * 1024 * 1024
const lines: LogLine[] = []
const listeners = new Set<(line: LogLine) => void>()
let file = ''

function logFile(): string {
  if (!file) {
    const dir = join(app.getPath('userData'), 'logs')
    mkdirSync(dir, { recursive: true })
    file = join(dir, 'app.log')
    try { if (statSync(file).size > MAX_FILE_BYTES) renameSync(file, `${file}.1`) } catch { /* no file yet */ }
  }
  return file
}

export function log(text: string, level: LogLine['level'] = 'log'): void {
  const line: LogLine = { at: Date.now(), level, text }
  lines.push(line)
  if (lines.length > MAX_LINES) lines.splice(0, lines.length - MAX_LINES)
  for (const fn of listeners) fn(line)
  appendFile(logFile(), `${new Date(line.at).toISOString()} ${level.toUpperCase()} ${text}\n`, { mode: 0o600 }, () => {})
}
export const logError = (text: string): void => log(text, 'error')
export const recentLogs = (): LogLine[] => [...lines]
export function onLog(fn: (line: LogLine) => void): () => void { listeners.add(fn); return () => listeners.delete(fn) }
