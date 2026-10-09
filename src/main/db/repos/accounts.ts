// Last known connection state per social platform (was data/accounts.json).
import { PLATFORMS, type AccountState, type ConnectionState, type Platform } from '@shared/types'
import { stmt, type DB } from '../database'

export type SavedAccount = Pick<AccountState, 'state' | 'checkedAt' | 'detail'>
interface Row { platform: string; state: string; checked_at: number | null; detail: string | null }

export function loadAccounts(db: DB): Partial<Record<Platform, SavedAccount>> {
  const out: Partial<Record<Platform, SavedAccount>> = {}
  for (const r of stmt(db, 'SELECT platform, state, checked_at, detail FROM social_accounts').all() as Row[]) {
    if (!PLATFORMS.includes(r.platform as Platform)) continue
    out[r.platform as Platform] = { state: r.state as ConnectionState, checkedAt: r.checked_at ?? undefined, detail: r.detail ?? undefined }
  }
  return out
}

export function saveAccount(db: DB, platform: Platform, a: SavedAccount, now = Date.now()): void {
  stmt(db, `INSERT INTO social_accounts (platform, state, checked_at, detail, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT (platform) DO UPDATE SET state = excluded.state, checked_at = excluded.checked_at, detail = excluded.detail, updated_at = excluded.updated_at`)
    .run(platform, a.state, a.checkedAt ?? null, a.detail ?? null, now)
}
