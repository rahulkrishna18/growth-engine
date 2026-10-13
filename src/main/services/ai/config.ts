// Which AI key and model the app uses.
//   Key: Settings → AI (administrator; encrypted with safeStorage, i.e. the
//   Keychain) first, else ANTHROPIC_API_KEY. In development the app reads
//   .env from the project folder at start-up; packaged apps never do.
//   Model: Settings → AI, else GE_CLAUDE_MODEL, else claude-sonnet-4-6.
//   Test mode (JSD_AI_FAKE=1, set only by the test scripts): canned answers,
//   no network, no cost.
import { app, safeStorage } from 'electron'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { AiStatus } from '@shared/types'
import { db } from '../../db'
import { getSetting, setSetting } from '../../db/repos/settings'
import { KEY_STORE, osOf } from '@shared/platform'

export const DEFAULT_MODEL = 'claude-sonnet-4-6'
export const isFakeAi = (): boolean => process.env.JSD_AI_FAKE === '1'

// Development only: ANTHROPIC_API_KEY and GE_CLAUDE_MODEL from .env (values
// already set in the environment win). Nothing from it is ever logged.
export function loadDevEnv(): void {
  if (app.isPackaged) return
  const file = join(app.getAppPath(), '.env')
  if (!existsSync(file)) return
  for (const line of readFileSync(file, 'utf8').split('\n')) {
    const m = /^\s*(ANTHROPIC_API_KEY|GE_CLAUDE_MODEL)\s*=\s*(.*?)\s*$/.exec(line)
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
}

function storedKey(): string {
  const enc = getSetting<string | null>(db(), 'ai.apiKey', null)
  if (!enc || !safeStorage.isEncryptionAvailable()) return ''
  try { return safeStorage.decryptString(Buffer.from(enc, 'base64')) } catch { return '' }
}
export function apiKey(): string { return storedKey() || (process.env.ANTHROPIC_API_KEY || '').trim() }
export function aiModel(): string { return getSetting<string | null>(db(), 'ai.model', null) || (process.env.GE_CLAUDE_MODEL || '').trim() || DEFAULT_MODEL }

export function aiStatusBase(): Omit<AiStatus, 'usage'> {
  if (isFakeAi()) return { configured: true, source: 'test', model: 'test' }
  const stored = storedKey()
  if (stored) return { configured: true, source: 'settings', model: aiModel(), keyHint: stored.slice(-4) }
  if ((process.env.ANTHROPIC_API_KEY || '').trim()) return { configured: true, source: 'env', model: aiModel() }
  return { configured: false, source: 'none', model: aiModel() }
}

export function saveApiKey(key: string | null): void {
  if (!key) { setSetting(db(), 'ai.apiKey', null); return }
  if (!safeStorage.isEncryptionAvailable()) throw new Error(`Encryption with ${KEY_STORE[osOf(process.platform)]} is not available, so the key cannot be stored safely.`)
  setSetting(db(), 'ai.apiKey', safeStorage.encryptString(key.trim()).toString('base64'))
}
export function saveModel(model: string | null): void { setSetting(db(), 'ai.model', model || null) }
