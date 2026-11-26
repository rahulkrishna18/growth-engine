// Reddit posts are published by the user. Reddit's filters removed posts made
// from any automated browser in the POC tests (2026-10-07), and kept posts
// made in Chrome started without automation. So:
//
//   1. The draft opens in Google Chrome (no automation) with the app's own
//      Chrome profile, at the subreddit's submit page with the title and body
//      in the link (Copy title / Copy body in the app if Reddit ignores them).
//   2. The user reviews it and clicks Post in Chrome.
//   3. Finding the post ID, fastest first: Reddit's ?created=t3_<id>
//      redirect in Chrome's History (then Chrome is closed for the user),
//      "I've posted" (closes Chrome, reads History once more, then looks the
//      post up by title), or the user pastes the post link.
//   4. The status comes only from Reddit itself: the post is checked by ID in
//      the app's signed-in Reddit session (live / removed), again after about
//      2 and 10 minutes because Reddit's filters act late, and on demand.
import { app } from 'electron'
import type { ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { EventEmitter } from 'node:events'
import type { RedditDraft, RedditPost, Result } from '@shared/types'
import { db } from '../db'
import { markOpenDraftsUnconfirmed, recentRedditPosts, upsertRedditPost } from '../db/repos/reddit-posts'
import { createdPostVisits, launchChrome, locateChrome, quitChrome } from './chrome'
import { jobQueue } from './job-queue'
import { log, logError } from './logger'

const SUBMIT_URL_MAX = 6000 // longer drafts: the body goes via Copy body only
const WATCH_EVERY_MS = 2500
const RECHECK_AFTER_MS = [2 * 60 * 1000, 10 * 60 * 1000]
const KEEP_POSTS = 200

interface VerifyResult { found: boolean; url?: string; author?: string; removedBy?: string; deleted?: boolean; subreddit?: string }
interface FindResult { found: boolean; thingId?: string; url?: string }
interface Active { postId: string; child: ChildProcess | null; startedAt: number; watcher: NodeJS.Timeout | null; closing: boolean }

export const profileDir = (): string => join(app.getPath('userData'), 'chrome-profile')

export function submitUrl(draft: RedditDraft): { url: string; bodyInUrl: boolean } {
  const url = new URL(`https://www.reddit.com/r/${encodeURIComponent(draft.subreddit)}/submit/`)
  url.searchParams.set('type', 'TEXT')
  url.searchParams.set('title', draft.title)
  if (draft.text) url.searchParams.set('text', draft.text)
  if (url.toString().length > SUBMIT_URL_MAX) url.searchParams.delete('text')
  return { url: url.toString(), bodyInUrl: url.searchParams.has('text') }
}

export function thingIdFromUrl(value: string): string | null {
  try {
    const u = new URL(value.trim())
    if (!/(^|\.)reddit\.com$/i.test(u.hostname) && u.hostname !== 'redd.it') return null
    const m = /\/comments\/([a-z0-9]+)/i.exec(u.pathname) || (u.hostname === 'redd.it' ? /^\/([a-z0-9]+)/i.exec(u.pathname) : null)
    return m ? `t3_${m[1].toLowerCase()}` : null
  } catch { return null }
}

class RedditPosts extends EventEmitter {
  private posts: RedditPost[]
  private active: Active | null = null
  private timers = new Map<string, NodeJS.Timeout>()

  constructor() {
    super()
    // A draft that was open when the app closed: Chrome is gone, so the ID is
    // unknown; the user can paste the link or check again.
    markOpenDraftsUnconfirmed(db(), 'The app closed while the draft was open. If you posted it, paste its link or check again.', Date.now())
    this.posts = recentRedditPosts(db(), KEEP_POSTS).reverse() // oldest first, like openDraft order
    // Posts left "Verifying" because Reddit refused the check (before this was handled).
    for (const p of this.posts) {
      if (p.status === 'submitted' && p.thingId && /^Could not verify it/.test(p.note || '')) this.changed(p, { status: 'unconfirmed', url: p.url || openLink(p.thingId), note: unverifiable(p.note!.replace(/^Could not verify it: /, '')) })
    }
  }

  // Newest first; `visible` limits it to what the signed-in person may see.
  list(visible: (post: RedditPost) => boolean = () => true): RedditPost[] { return [...this.posts].reverse().filter(visible) }
  get(id: string): RedditPost | undefined { const p = this.find(id); return p ? { ...p } : undefined }

  async openDraft(input: RedditDraft, userId?: string): Promise<Result<RedditPost>> {
    const checked = cleanDraft(input)
    if (!checked.ok) return checked
    const draft = checked.value
    if (this.active) return { ok: false, error: 'A Reddit draft is already open in Chrome. Finish or cancel it first.' }
    const exe = await locateChrome()
    if (!exe) return { ok: false, error: 'Google Chrome was not found. Install Chrome to publish Reddit posts.', code: 'NO_CHROME' }
    mkdirSync(profileDir(), { recursive: true, mode: 0o700 })
    const { url, bodyInUrl } = submitUrl(draft)
    const now = Date.now()
    const post: RedditPost = { ...draft, id: randomUUID(), status: 'draft_open', createdAt: now, openedAt: now, checks: 0, prefilled: bodyInUrl,
      ...(userId ? { userId } : {}), ...(input.projectId ? { projectId: input.projectId } : {}), ...(input.aiSuggestionId ? { aiSuggestionId: input.aiSuggestionId } : {}) }
    this.posts.push(post)
    if (this.posts.length > KEEP_POSTS) this.posts.splice(0, this.posts.length - KEEP_POSTS)
    const child = launchChrome(exe, profileDir(), url)
    this.active = { postId: post.id, child, startedAt: now, watcher: null, closing: false }
    child.on('exit', () => this.chromeExited(post.id))
    this.active.watcher = setInterval(() => this.watchHistory(post.id), WATCH_EVERY_MS)
    log(`[reddit post] Opened Google Chrome (no automation) at r/${draft.subreddit}/submit${bodyInUrl ? '' : ' (body too long for the link: use Copy body)'}.`)
    this.changed(post)
    return { ok: true, value: post }
  }

  // Copy & open (D11): published on Reddit by the person and marked posted
  // here. With its link the ID is known (verified, tracked in Analytics);
  // without it the card asks for the link.
  async markedByHand(input: RedditDraft & { link?: string; copiedAt?: number }, userId?: string): Promise<Result<RedditPost>> {
    const checked = cleanDraft(input)
    if (!checked.ok) return checked
    const link = String(input.link || '').trim()
    const thingId = link ? thingIdFromUrl(link) : null
    if (link && !thingId) return { ok: false, error: 'That is not a Reddit post link (…/comments/<id>/…). On Reddit: Share → Copy link.' }
    const now = Date.now()
    const copiedAt = Number(input.copiedAt) || now
    const post: RedditPost = { ...checked.value, id: randomUUID(), status: thingId ? 'submitted' : 'unconfirmed', createdAt: Math.min(copiedAt, now), openedAt: now, checks: 0,
      ...(thingId ? { thingId, url: openLink(thingId), note: 'Marked as posted. Verifying…' } : { note: 'Marked as posted. Paste its link (on Reddit: Share → Copy link) so Analytics can track it.' }),
      ...(userId ? { userId } : {}), ...(input.projectId ? { projectId: input.projectId } : {}), ...(input.aiSuggestionId ? { aiSuggestionId: input.aiSuggestionId } : {}) }
    this.posts.push(post)
    if (this.posts.length > KEEP_POSTS) this.posts.splice(0, this.posts.length - KEEP_POSTS)
    this.changed(post)
    log(`[reddit post] Marked as posted by hand in r/${post.subreddit}${thingId ? ` (${thingId})` : ' (no link yet)'}.`)
    if (thingId) this.verify(post).catch(() => {})
    return { ok: true, value: { ...post } }
  }

  // "I've posted": close Chrome (it writes History on quit); chromeExited()
  // then looks for the post.
  async markPosted(id: string): Promise<Result> {
    const post = this.find(id)
    if (!post) return { ok: false, error: 'Unknown draft.' }
    if (this.active?.postId === id && this.active.child && this.active.child.exitCode === null) {
      this.active.closing = true
      this.changed(post, { note: 'Closing Chrome and looking for your post…' })
      await quitChrome(this.active.child)
      return { ok: true, value: undefined }
    }
    await this.locate(post)
    return { ok: true, value: undefined }
  }

  async cancel(id: string): Promise<Result> {
    const post = this.find(id)
    if (!post) return { ok: false, error: 'Unknown draft.' }
    this.changed(post, { status: 'cancelled', note: 'Draft cancelled.' })
    if (this.active?.postId === id) {
      const { child } = this.active
      this.stopActive()
      if (child) await quitChrome(child)
    }
    return { ok: true, value: undefined }
  }

  async setUrl(id: string, url: string): Promise<Result> {
    const post = this.find(id)
    if (!post) return { ok: false, error: 'Unknown draft.' }
    const thingId = thingIdFromUrl(url)
    if (!thingId) return { ok: false, error: 'That is not a Reddit post link (…/comments/<id>/…).' }
    if (this.active?.postId === id) this.stopActive()
    this.changed(post, { thingId, status: 'submitted', note: 'Verifying the link…' })
    await this.verify(post)
    return { ok: true, value: undefined }
  }

  async recheck(id: string): Promise<Result> {
    const post = this.find(id)
    if (!post) return { ok: false, error: 'Unknown draft.' }
    if (post.thingId) await this.verify(post)
    else await this.locate(post)
    return { ok: true, value: undefined }
  }

  stop(): void {
    for (const t of this.timers.values()) clearTimeout(t)
    if (this.active?.watcher) clearInterval(this.active.watcher)
  }

  // ---- finding the post ID ----
  private async watchHistory(id: string): Promise<void> {
    const post = this.find(id)
    if (!post || post.status !== 'draft_open' || !this.active || this.active.postId !== id) return
    const visit = (await createdPostVisits(profileDir(), this.active.startedAt))[0]
    if (!visit || post.status !== 'draft_open') return
    log(`[reddit post] Reddit created ${visit.thingId} in r/${visit.subreddit}. Closing Chrome and verifying…`)
    this.changed(post, { status: 'submitted', thingId: visit.thingId, subreddit: visit.subreddit || post.subreddit, note: 'Reddit created the post. Verifying…' })
    const child = this.active.child
    this.stopActive()
    // Give Reddit's page a moment to settle before closing Chrome for the user.
    if (child) setTimeout(() => { quitChrome(child).catch(() => {}) }, 2000)
    await this.verify(post)
  }

  private async chromeExited(id: string): Promise<void> {
    const post = this.find(id)
    const active = this.active?.postId === id ? this.active : null
    if (!post || !active) return
    // A Chrome already running with this profile takes the link and this
    // one exits at once: the draft is in that window, keep watching History.
    if (!active.closing && Date.now() - active.startedAt < 5000) {
      active.child = null
      this.changed(post, { note: 'Chrome was already open, so the draft opened in that window. Post it there, then click "I\'ve posted".' })
      return
    }
    this.stopActive()
    if (post.status !== 'draft_open') return
    await this.locate(post, active.startedAt)
  }

  // After Chrome closed (or on demand) without a known ID: History once more,
  // then a lookup by subreddit and title.
  private async locate(post: RedditPost, since = post.openedAt): Promise<void> {
    if (post.thingId) { await this.verify(post); return }
    await new Promise((r) => setTimeout(r, 1000)) // Chrome flushes History on quit
    const visit = (await createdPostVisits(profileDir(), since)).find((v) => !v.subreddit || v.subreddit.toLowerCase() === post.subreddit.toLowerCase())
    if (visit) {
      this.changed(post, { status: 'submitted', thingId: visit.thingId, note: 'Reddit created the post. Verifying…' })
      await this.verify(post)
      return
    }
    this.changed(post, { note: 'Looking for your post on Reddit…' })
    const r = await jobQueue().enqueue<FindResult>({ kind: 'findRedditPost', platform: 'reddit', background: true, userId: post.userId, projectId: post.projectId, args: { subreddit: post.subreddit, title: post.title, since } })
    if (r.ok && r.value.found && r.value.thingId) {
      this.changed(post, { status: 'submitted', thingId: r.value.thingId, url: r.value.url })
      await this.verify(post)
      return
    }
    const why = r.ok ? '' : r.code === 'NOT_LOGGED_IN' ? ' Connect Reddit on the Accounts page so the app can look it up.' : ` (${r.error})`
    this.changed(post, { status: 'unconfirmed', note: `The post was not found.${why} If you posted it, paste its link or check again.` })
  }

  // ---- the status, from Reddit ----
  private async verify(post: RedditPost): Promise<void> {
    if (!post.thingId) return
    const r = await jobQueue().enqueue<VerifyResult>({ kind: 'verifyRedditPost', platform: 'reddit', background: true, userId: post.userId, projectId: post.projectId, args: { thingId: post.thingId } })
    const checks = post.checks + 1
    if (!r.ok && r.code === 'NOT_LOGGED_IN') {
      this.changed(post, { checks, checkedAt: Date.now(), note: 'Connect Reddit on the Accounts page so the app can verify it.' })
    } else if (!r.ok) {
      // Reddit refuses the status check (HTTP 403 since Nov 2026, T18): not
      // "Verifying" for ever; the person opens it on Reddit to see it.
      this.changed(post, { checks, checkedAt: Date.now(), status: 'unconfirmed', url: post.url || openLink(post.thingId), note: unverifiable(r.error) })
      return
    } else if (!r.value.found) {
      this.changed(post, { checks, checkedAt: Date.now(), status: checks >= 2 ? 'unconfirmed' : 'submitted', note: 'Reddit does not list this post (yet).' })
    } else if (r.value.removedBy || r.value.deleted) {
      this.changed(post, { checks, checkedAt: Date.now(), status: 'removed', url: r.value.url, author: r.value.author, removedBy: r.value.deleted ? 'deleted' : r.value.removedBy, note: removalNote(r.value) })
    } else {
      this.changed(post, { checks, checkedAt: Date.now(), status: 'live', url: r.value.url, author: r.value.author, removedBy: undefined, note: checks <= RECHECK_AFTER_MS.length ? 'Live. Checking again in a few minutes, because Reddit\'s filters can act late.' : 'Live.' })
    }
    this.scheduleRecheck(post)
  }

  private scheduleRecheck(post: RedditPost): void {
    const delay = RECHECK_AFTER_MS[post.checks - 1]
    if (!delay || post.status === 'removed' || post.status === 'cancelled' || this.timers.has(post.id)) return
    this.timers.set(post.id, setTimeout(() => { this.timers.delete(post.id); this.verify(post).catch(() => {}) }, delay))
  }

  // ---- helpers ----
  private stopActive(): void {
    if (this.active?.watcher) clearInterval(this.active.watcher)
    this.active = null
  }
  private find(id: string): RedditPost | undefined { return this.posts.find((p) => p.id === id) }
  private changed(post: RedditPost, patch: Partial<RedditPost> = {}): void {
    Object.assign(post, patch)
    try { upsertRedditPost(db(), post) } catch (e) { logError(`Could not save Reddit post ${post.id}: ${(e as Error).message}`) }
    this.emit('post', { ...post })
  }
}

function removalNote(v: VerifyResult): string {
  if (v.deleted) return 'The post was deleted.'
  if (v.removedBy === 'reddit') return 'Removed by Reddit\'s filters.'
  if (v.removedBy === 'moderator') return 'Removed by the subreddit\'s moderators.'
  if (v.removedBy === 'automod_filtered') return 'Held by AutoModerator for review.'
  return `Removed (${v.removedBy}).`
}

let instance: RedditPosts | null = null
export function redditPosts(): RedditPosts {
  if (!instance) instance = new RedditPosts()
  return instance
}

// The post's address from its ID (Reddit redirects /comments/<id> to the full link).
const openLink = (thingId?: string): string | undefined => (thingId ? `https://www.reddit.com/comments/${thingId.replace(/^t3_/i, '')}/` : undefined)
const unverifiable = (error: string): string => `Reddit did not let the app check this post (${error.replace(/^Reddit did not answer the post check \(|\)\.?$/g, '')}). Open it on Reddit to see whether it is live.`

// Subreddit and title checked, everything trimmed.
function cleanDraft(input: RedditDraft): Result<RedditDraft> {
  const draft: RedditDraft = {
    subreddit: String(input.subreddit || '').replace(/^\/?r\//i, '').trim(),
    title: String(input.title || '').trim(), text: String(input.text || '').trim(), flair: String(input.flair || '').trim(),
  }
  if (!/^[A-Za-z0-9_]{3,21}$/.test(draft.subreddit)) return { ok: false, error: 'Enter a valid subreddit name, without r/.' }
  if (!draft.title) return { ok: false, error: 'Enter a title.' }
  if (draft.title.length > 300) return { ok: false, error: 'Reddit titles can be at most 300 characters.' }
  return { ok: true, value: draft }
}
