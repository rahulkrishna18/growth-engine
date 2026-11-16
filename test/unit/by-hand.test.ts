// "Not posted after all" (T15): a reply or post marked posted by hand but
// never posted is taken back, while it has not been found on the platform.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PublicUser } from '@shared/types'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import { syncTargets } from '../../src/main/db/repos/engagement'
import { findUserByEmail, insertUser, toPublicUser } from '../../src/main/db/repos/users'
import { unmarkPost, unmarkReply, unmarkTarget } from '../../src/main/services/by-hand'

let ann: PublicUser
let bob: PublicUser
beforeEach(async () => {
  await initDatabase(mkdtempSync(join(tmpdir(), 'jsd-byhand-')))
  for (const id of ['ann', 'bob']) insertUser(db(), { id, email: `${id}@example.com`, name: id, passwordHash: 'x', role: 'member' })
  ann = toPublicUser(findUserByEmail(db(), 'ann@example.com')!)
  bob = toPublicUser(findUserByEmail(db(), 'bob@example.com')!)
  db().prepare("INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES ('p1', 'ann', 'P', 1, 1)").run()
  db().prepare(`INSERT INTO discovered_posts (id, user_id, project_id, platform, external_id, url, title, body, author, author_headline, community, posted_at, posted_at_approx, relative_time,
    first_seen_at, fetched_at, keyword_matches, content_hash, status, created_at, updated_at) VALUES ('d1', 'ann', 'p1', 'x', 'x:1', 'https://x.com/a/status/1', '', 'b', 'a', '', '', 1, 0, '', 1, 1, '[]', 'h', 'commented', 1, 1)`).run()
  const c = db().prepare("INSERT INTO comments (id, user_id, project_id, post_id, platform, post_url, text, status, job_id, external_id, created_at, posted_at) VALUES (?, 'ann', 'p1', 'd1', 'x', 'https://x.com/a/status/1', ?, 'posted', ?, ?, 1, 2)")
  c.run('byhand', 'Marked but never posted', null, null)
  c.run('found', 'Posted and found', null, 'x:9')
  c.run('byapp', 'Posted by the app earlier', 'job1', null)
  db().prepare("INSERT INTO created_posts (id, platform, status, body, url, user_id, project_id, created_at, opened_at, updated_at) VALUES ('cp1', 'linkedin', 'published', 'A post', NULL, 'ann', 'p1', 1, 2, 2), ('cp2', 'linkedin', 'published', 'Linked', 'https://www.linkedin.com/feed/update/urn:li:activity:5/', 'ann', 'p1', 1, 2, 2)").run()
  syncTargets(db(), 10)
})
afterEach(() => closeDatabase())

describe('not posted after all', () => {
  it('a reply: taken back with its analytics entry; the post is new again when no reply is left', () => {
    expect(unmarkReply(bob, 'byhand').ok).toBe(false)                                              // not theirs
    expect(unmarkReply(ann, 'found')).toMatchObject({ ok: false, error: expect.stringMatching(/found on the site/) })
    expect(unmarkReply(ann, 'byapp')).toMatchObject({ ok: false, error: expect.stringMatching(/marked as posted yourself/) })
    expect(unmarkReply(ann, 'byhand').ok).toBe(true)
    expect(db().prepare("SELECT COUNT(*) AS n FROM comments WHERE id = 'byhand'").get()).toEqual({ n: 0 })
    expect(db().prepare("SELECT COUNT(*) AS n FROM engagement_targets WHERE ref_id = 'byhand'").get()).toEqual({ n: 0 })
    expect(db().prepare("SELECT status FROM discovered_posts WHERE id = 'd1'").get()).toEqual({ status: 'commented' })   // other replies remain
    db().prepare("DELETE FROM comments WHERE id IN ('found', 'byapp')").run()
    db().prepare("INSERT INTO comments (id, user_id, project_id, post_id, platform, post_url, text, status, created_at, posted_at) VALUES ('last', 'ann', 'p1', 'd1', 'x', 'u', 't', 'posted', 1, 2)").run()
    unmarkReply(ann, 'last')
    expect(db().prepare("SELECT status FROM discovered_posts WHERE id = 'd1'").get()).toEqual({ status: 'new' })
  })

  it('a post: only while it has no link; also from its Analytics item', () => {
    expect(unmarkPost(ann, 'cp2')).toMatchObject({ ok: false, error: expect.stringMatching(/has its link/) })
    const t = db().prepare("SELECT id FROM engagement_targets WHERE kind = 'post' AND ref_id = 'cp1'").get() as { id: string }
    expect(unmarkTarget(ann, t.id).ok).toBe(true)
    expect(db().prepare("SELECT COUNT(*) AS n FROM created_posts WHERE id = 'cp1'").get()).toEqual({ n: 0 })
    expect(db().prepare("SELECT COUNT(*) AS n FROM engagement_targets WHERE ref_id = 'cp1'").get()).toEqual({ n: 0 })
  })
})
