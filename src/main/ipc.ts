// IPC handlers: the only way the UI reaches the app (see src/preload).
// Everything except signing in requires a signed-in person, checked here in
// the main process; data is limited to what that person may see
// (administrators see everyone's).
import { app, BrowserWindow, clipboard, ClipboardItem, dialog, ipcMain, shell, type IpcMainInvokeEvent } from 'electron'
import { EVENTS, IPC, type EventPayloads } from '@shared/ipc'
import {
  PLATFORMS, type Job, type JobKind, type JobRequest, type NewUserInput, type Platform, type PostQuery, type PostStatus, type ProjectInput,
  type PublicUser, type RedditDraft, type RedditPost, type Role, type SystemInfo, type ThemeSource,
} from '@shared/types'
import { db } from './db'
import { logActivity, recentActivity } from './db/repos/activity'
import { getPost, getPostRow, insertComment, queryPosts, setPostStatus } from './db/repos/posts'
import { listUsers as listUserRows } from './db/repos/users'
import { accounts } from './services/accounts'
import { commentFromLink, expandLink, postFromLink } from './services/comment-link'
import { textToHtml } from './services/clipboard-html'
import { insertPublishedPost } from './db/repos/created-posts'
import { addPostLink } from './db/repos/engagement'
import { pickDocuments } from './services/documents'
import { unmarkPost, unmarkReply, unmarkTarget } from './services/by-hand'
import { dismissNews, draftFromNews, newsState, refreshNews, saveNewsTopics, suggestNewsTopics } from './services/news'
import { addPastedSamples, learnStyle, removeStyle, snoozeStyleRefresh, styleView, updateStyle } from './services/style'
import { getTheme, setTheme } from './services/appearance'
import { AuthError, authState, changeOwnPassword, currentUser, onAuthChange, requireAdmin, requireUser, setupAdmin, signIn, signOut, signUp } from './services/auth'
import { locateChrome } from './services/chrome'
import { discoverProject, postEvents, saveFoundPost } from './services/discovery'
import { scoringState, scoreProject } from './services/match'
import { jobQueue } from './services/job-queue'
import { onLog, recentLogs } from './services/logger'
import { createProject, currentProjectId, deleteProject, listProjects, projectEvents, projectFor, setCurrentProject, updateProject } from './services/projects'
import { redditPosts } from './services/reddit-posts'
import { createUser, listUsers, resetPassword, updateUser } from './services/users'
import { getSuggestion, usageSince } from './db/repos/ai'
import { rangeText } from '@shared/report-labels'
import type { AnalyticsCheckState, AnalyticsQuery, AnalyticsSettings, FoundPost, ReportFormat, ReportQuery } from '@shared/types'
import { buildDashboard, buildReport } from './services/reports'
import { checkWriteLimit, writeLimitsStatus } from './services/write-limits'
import { analyticsItem, buildAnalytics } from './services/analytics'
import { analyticsEvents, analyticsSettings, checkDay, checkState, estimateDay, limitsStatus, refreshTarget, saveAnalyticsSettings } from './services/engagement'
import { saveReport } from './services/report-export'
import { aiStatusBase, saveApiKey, saveModel } from './services/ai/config'
import { testAi } from './services/ai/client'
import { draftPost, regenerateReply, replyVersions, suggestReply } from './services/ai/drafter'
import { cancelSetup, setupFromWebsite, suggestPhrases } from './services/ai/project-setup'
import { AI_MODELS, type AiStatus, type PhraseRequest, type PostDraftRequest, type PromotionRequest, type RegenerateOptions } from '@shared/types'

// A PDF lists at most this many actions (the CSV lists all).
const PDF_ACTIONS = 1000

// Jobs the UI may start. verifyRedditPost / findRedditPost / redditCounts run
// only inside their flows; status through accounts.refresh(). No 'comment' or
// 'publish': replies and posts are copied and posted by the person on the site
// (posts.markReplied, compose.markPosted).
const UI_JOBS: JobKind[] = ['discover', 'editPost', 'deletePost', 'healthCheck', 'diagnostics']
const isPlatform = (p: unknown): p is Platform => PLATFORMS.includes(p as Platform)
const POST_STATUSES: PostStatus[] = ['new', 'commented', 'dismissed']

const jobVisible = (u: PublicUser) => (j: Job): boolean => u.role === 'admin' || j.userId === u.id
const redditVisible = (u: PublicUser) => (p: RedditPost): boolean => u.role === 'admin' || p.userId === u.id

export function registerIpc(getWindow: () => BrowserWindow | null): void {
  const send = <K extends keyof EventPayloads>(event: K, payload: EventPayloads[K]): void => {
    const win = getWindow()
    if (win && !win.isDestroyed()) win.webContents.send(EVENTS[event], payload)
  }
  // Events go out only for what the signed-in person may see.
  onAuthChange((state) => send('auth', state))
  accounts().on('accounts', (list) => { if (currentUser()) send('accounts', list) })
  accounts().on('signIn', (e) => { if (currentUser()) send('signIn', e) })
  jobQueue().on('job', (job: Job) => { const u = currentUser(); if (u && jobVisible(u)(job)) send('jobs', job) })
  redditPosts().on('post', (post: RedditPost) => { const u = currentUser(); if (u && redditVisible(u)(post)) send('reddit', post) })
  projectEvents.on('changed', () => { if (currentUser()) send('projects', null) })
  postEvents.on('changed', (projectId: string) => { const u = currentUser(); if (u && projectFor(u, projectId)) send('posts', projectId) })
  analyticsEvents.on('changed', () => { if (currentUser()) send('analytics', null) })
  analyticsEvents.on('check', (state: AnalyticsCheckState | null) => { if (currentUser()) send('analyticsCheck', state) })
  onLog((line) => { if (currentUser()?.role === 'admin') send('log', line) })

  // Every handler below needs a signed-in person (AuthError otherwise).
  // Arguments come from the other process untyped; each handler checks its own.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const handle = (channel: string, fn: (user: PublicUser, ...args: any[]) => unknown): void => {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ipcMain.handle(channel, (_e: IpcMainInvokeEvent, ...args: any[]) => fn(requireUser(), ...args))
  }

  // ---- signing in to the app (no session needed) ----
  ipcMain.handle(IPC.authState, () => authState())
  ipcMain.handle(IPC.authSetup, (_e, input) => setupAdmin(input || {}))
  ipcMain.handle(IPC.authSignIn, (_e, input) => signIn(input || {}))
  ipcMain.handle(IPC.authSignUp, (_e, input) => signUp(input || {}))
  ipcMain.handle(IPC.authSignOut, () => {
    const u = currentUser()
    if (u) jobQueue().cancelQueuedOf(u.id)
    signOut()
  })
  handle(IPC.authChangePassword, (_u, oldPassword: string, newPassword: string) => changeOwnPassword(oldPassword, newPassword))

  // ---- users (administrators) ----
  handle(IPC.usersList, () => listUsers())
  handle(IPC.usersCreate, (_u, input: NewUserInput) => createUser(input || ({} as NewUserInput)))
  handle(IPC.usersUpdate, (_u, id: string, patch: { name?: string; role?: Role; active?: boolean }) => updateUser(String(id), patch || {}))
  handle(IPC.usersResetPassword, (_u, id: string, password: string) => resetPassword(String(id), String(password || '')))

  // ---- social accounts (shared by everyone using the app on this Mac) ----
  handle(IPC.accountsList, () => accounts().list())
  handle(IPC.accountsRefresh, (_u, platform?: Platform) => { accounts().refresh(isPlatform(platform) ? [platform] : undefined) })
  handle(IPC.signIn, (u, platform: Platform) => {
    if (!isPlatform(platform)) return { ok: false, error: 'Unknown platform.' }
    logActivity(db(), { userId: u.id, userName: u.name, platform, action: 'social_sign_in_opened' })
    return accounts().startSignIn(platform)
  })
  handle(IPC.signInFinish, () => accounts().finishSignIn())
  handle(IPC.signOut, (u, platform: Platform) => {
    if (!isPlatform(platform)) return { ok: false, error: 'Unknown platform.' }
    logActivity(db(), { userId: u.id, userName: u.name, platform, action: 'social_sign_out' })
    return accounts().signOut(platform)
  })

  // ---- projects ----
  handle(IPC.projectsList, (u) => listProjects(u))
  handle(IPC.projectsCreate, (u, input: ProjectInput) => createProject(u, input || {}))
  handle(IPC.projectsUpdate, (u, id: string, input: ProjectInput) => updateProject(u, String(id), input || {}))
  handle(IPC.projectsDelete, (u, id: string) => deleteProject(u, String(id)))
  handle(IPC.projectsCurrent, (u) => currentProjectId(u))
  handle(IPC.projectsSetCurrent, (u, id: string | null) => setCurrentProject(u, id ? String(id) : null))

  // ---- the inbox ----
  handle(IPC.postsQuery, (u, q: PostQuery) => {
    if (!q || !projectFor(u, String(q.projectId))) return { ok: false, error: 'That project does not exist or is not yours.' }
    const s = scoringState(String(q.projectId))
    return { ok: true, value: { ...queryPosts(db(), { ...q, platforms: (q.platforms || []).filter(isPlatform) }), scoring: !!s.progress, ...(s.progress ? { scoringProgress: { ...s.progress } } : {}), ...(s.error ? { scoringError: s.error } : {}) } }
  })
  handle(IPC.postsSetStatus, (u, id: string, status: PostStatus) => {
    const row = getPostRow(db(), String(id))
    if (!row || !projectFor(u, row.project_id)) return { ok: false, error: 'That post does not exist or is not yours.' }
    if (!POST_STATUSES.includes(status)) return { ok: false, error: 'Unknown status.' }
    setPostStatus(db(), row.id, status)
    postEvents.emit('changed', row.project_id)
    return { ok: true, value: getPost(db(), row.id) }
  })
  // The person copied the reply, posted it themselves on the site, and says so:
  // recorded like a posted comment. With the comment's link it is tracked by
  // its ID at once; otherwise analytics finds it among our comments on the
  // post (also when its text was edited there).
  handle(IPC.postsMarkReplied, async (u, id: string, text: string, suggestionId?: string, commentLink?: string, copiedAt?: number) => {
    const row = getPostRow(db(), String(id))
    if (!row || !projectFor(u, row.project_id)) return { ok: false, error: 'That post does not exist or is not yours.' }
    const comment = String(text || '').trim()
    if (!comment) return { ok: false, error: 'Write a reply first.' }
    const platform = row.platform as Platform
    const link = String(commentLink || '').trim() ? commentFromLink(platform, row.url, await expandLink(String(commentLink))) : null
    if (link && !link.ok) return link
    const suggestion = suggestionId ? getSuggestion(db(), String(suggestionId)) : undefined
    insertComment(db(), {
      userId: u.id, projectId: row.project_id, postId: row.id, platform, postUrl: row.url, text: comment, status: 'posted', jobId: null, at: Date.now(), createdAt: Number(copiedAt) || undefined,
      suggestionId: suggestion ? suggestion.id : null, edited: suggestion ? comment !== (suggestion.comment || '').trim() : null,
      ...(link?.ok ? { externalId: link.value.id, commentUrl: link.value.url, idSource: 'pasted' as const } : {}),
    })
    setPostStatus(db(), row.id, 'commented')
    logActivity(db(), { userId: u.id, userName: u.name, projectId: row.project_id, platform, action: 'comment_marked_posted', entityType: 'post', entityId: row.id })
    postEvents.emit('changed', row.project_id)
    return { ok: true, value: getPost(db(), row.id) }
  })
  // A LinkedIn or X post the person copied, published themselves and marked
  // posted: recorded for reports; with its link, analytics tracks it too.
  handle(IPC.composeMarkPosted, async (u, input: { platform: Platform; text: string; projectId?: string; suggestionId?: string; link?: string; copiedAt?: number }) => {
    const platform = input?.platform
    if (platform !== 'linkedin' && platform !== 'x') return { ok: false, error: 'Choose LinkedIn or X.' }
    const body = String(input.text || '').trim()
    if (!body) return { ok: false, error: 'Write the post first.' }
    if (input.projectId && !projectFor(u, String(input.projectId))) return { ok: false, error: 'That project does not exist or is not yours.' }
    const link = String(input.link || '').trim() ? postFromLink(platform, await expandLink(String(input.link))) : null
    if (link && !link.ok) return link
    const suggestion = input.suggestionId ? getSuggestion(db(), String(input.suggestionId)) : undefined
    const id = insertPublishedPost(db(), { userId: u.id, projectId: input.projectId || null, platform, body, url: link?.ok ? link.value : null, aiSuggestionId: suggestion ? suggestion.id : null, copiedAt: Number(input.copiedAt) || undefined })
    logActivity(db(), { userId: u.id, userName: u.name, projectId: input.projectId || undefined, platform, action: 'post_marked_posted', entityType: 'post', entityId: id })
    return { ok: true, value: { id, url: link?.ok ? link.value : null } }
  })
  handle(IPC.postsUnmarkReplied, (u, commentId: string) => unmarkReply(u, String(commentId)))
  handle(IPC.composeUnmarkPosted, (u, postId: string) => unmarkPost(u, String(postId)))
  handle(IPC.analyticsUnmark, (u, id: string) => unmarkTarget(u, String(id)))
  handle(IPC.composeAddLink, async (u, postId: string, link: string) => {
    const row = db().prepare("SELECT platform, user_id FROM created_posts WHERE id = ? AND platform IN ('linkedin', 'x')").get(String(postId)) as { platform: Platform; user_id: string | null } | undefined
    if (!row || (u.role !== 'admin' && row.user_id !== u.id)) return { ok: false, error: 'That post does not exist or is not yours.' }
    const url = postFromLink(row.platform, await expandLink(String(link || '')))
    if (!url.ok) return url
    addPostLink(db(), String(postId), url.value)
    logActivity(db(), { userId: u.id, userName: u.name, platform: row.platform, action: 'post_link_added', entityType: 'post', entityId: String(postId) })
    return { ok: true, value: { url: url.value } }
  })
  handle(IPC.postsSaveFound, (u, projectId: string, post: FoundPost) => saveFoundPost(u, String(projectId), (post || {}) as never))
  handle(IPC.discoveryRun, (u, projectId: string, platforms?: Platform[]) => discoverProject(u, String(projectId), Array.isArray(platforms) ? platforms.filter(isPlatform) : undefined))
  handle(IPC.postsScore, (u, projectId: string) => scoreProject(u, String(projectId)))

  // ---- AI (drafts only: nothing is published without the person) ----
  const DAY = 24 * 60 * 60 * 1000
  const aiStatus = (u: PublicUser): AiStatus => ({ ...aiStatusBase(), ...(u.role === 'admin' ? { usage: { day: usageSince(db(), Date.now() - DAY), month: usageSince(db(), Date.now() - 30 * DAY) } } : {}) })
  handle(IPC.aiStatus, (u) => aiStatus(u))
  handle(IPC.aiSave, (u, settings: { apiKey?: string | null; model?: string | null }) => {
    requireAdmin()
    try {
      if (settings && settings.apiKey !== undefined) saveApiKey(settings.apiKey ? String(settings.apiKey) : null)
      if (settings && settings.model !== undefined) {
        if (settings.model && !AI_MODELS.some((m) => m.id === settings.model)) return { ok: false, error: 'Choose one of the listed models.' }
        saveModel(settings.model || null)
      }
    } catch (e) { return { ok: false, error: (e as Error).message } }
    logActivity(db(), { userId: u.id, userName: u.name, action: 'ai_settings_changed', detail: [settings?.apiKey !== undefined && (settings.apiKey ? 'key replaced' : 'key removed'), settings?.model !== undefined && `model ${settings.model || 'default'}`].filter(Boolean).join(', ') })
    return { ok: true, value: aiStatus(u) }
  })
  handle(IPC.aiTest, () => { requireAdmin(); return testAi() })
  handle(IPC.aiSuggest, (u, postId: string, promotion?: PromotionRequest) => suggestReply(u, String(postId), promotion))
  handle(IPC.aiRegenerate, (u, postId: string, options?: RegenerateOptions) => regenerateReply(u, String(postId), options || {}))
  handle(IPC.aiVersions, (u, postId: string) => replyVersions(u, String(postId)))
  handle(IPC.aiDraftPost, (u, request: PostDraftRequest) => draftPost(u, request || ({} as PostDraftRequest)))
  handle(IPC.aiSetupProject, (u, url: string, documentIds?: string[]) => setupFromWebsite(u, String(url ?? ''), (p) => send('projectSetup', p), Array.isArray(documentIds) ? documentIds.map(String) : []))
  handle(IPC.aiSuggestPhrases, (u, request: PhraseRequest) => suggestPhrases(u, request || ({} as PhraseRequest)))
  handle(IPC.aiPickDocuments, (u) => pickDocuments(u.id, getWindow()))
  handle(IPC.aiCancelSetupProject, (u) => cancelSetup(u))

  // ---- reports and dashboard (members: their own actions; administrators: everyone's) ----
  const savedFiles = new Set<string>() // what "Show in Finder" may reveal
  handle(IPC.reportsGet, (u, query: ReportQuery) => buildReport(db(), u, query || {}))
  handle(IPC.reportsExport, async (u, query: ReportQuery, format: ReportFormat) => {
    if (format !== 'csv' && format !== 'pdf') return { ok: false, error: 'Unknown file type.' }
    // CSV: every action; PDF: the latest PDF_ACTIONS (its counts still cover all).
    const report = buildReport(db(), u, query || {}, format === 'csv' ? Number.MAX_SAFE_INTEGER : PDF_ACTIONS)
    if (!report.ok) return report
    const saved = await saveReport(getWindow(), report.value, format)
    if (!saved.ok) return saved
    savedFiles.add(saved.value.path)
    logActivity(db(), { userId: u.id, userName: u.name, projectId: report.value.query.projectId, action: 'report_exported', detail: `${format.toUpperCase()}, ${rangeText(report.value.query.from, report.value.query.to)}, ${report.value.scope}, ${report.value.rows.length} actions` })
    return { ok: true, value: { path: saved.value.path, actions: report.value.rows.length } }
  })
  handle(IPC.dashboardGet, (u, projectId: string | null) => buildDashboard(db(), u, projectId ? String(projectId) : null))
  // ---- analytics (members: their own; administrators: everyone's) ----
  // ---- news (T05) ----
  handle(IPC.newsState, (u, projectId: string) => newsState(u, String(projectId)))
  handle(IPC.newsSuggestTopics, (u, projectId: string) => suggestNewsTopics(u, String(projectId)))
  handle(IPC.newsSetTopics, (u, projectId: string, topics: string[]) => saveNewsTopics(u, String(projectId), topics))
  handle(IPC.newsRefresh, (u, projectId: string) => refreshNews(u, String(projectId)))
  handle(IPC.newsDismiss, (u, id: string) => dismissNews(u, String(id)))
  handle(IPC.newsDraft, (u, id: string, platform: Platform) => (isPlatform(platform) ? draftFromNews(u, String(id), platform) : { ok: false, error: 'Choose a platform.' }))

  // ---- writing style (T07) ----
  handle(IPC.styleGet, (_u, platform: Platform) => (isPlatform(platform) ? styleView(platform) : null))
  handle(IPC.styleLearn, (u, platform: Platform, fromPlatform?: boolean) => learnStyle(u, platform, { fromPlatform: !!fromPlatform }))
  handle(IPC.styleAddSamples, (u, platform: Platform, text: string) => addPastedSamples(u, platform, String(text ?? '')))
  handle(IPC.styleUpdate, (u, platform: Platform, patch: { enabled?: boolean; keepHouseStyle?: boolean; description?: string }) => updateStyle(u, platform, patch || {}))
  handle(IPC.styleRemove, (u, platform: Platform) => removeStyle(u, platform))
  handle(IPC.styleSnooze, (_u, platform: Platform) => snoozeStyleRefresh(platform))

  handle(IPC.analyticsGet, (u, query: AnalyticsQuery) => buildAnalytics(db(), u, query || {}, limitsStatus()))
  handle(IPC.analyticsItem, (u, id: string) => analyticsItem(db(), u, String(id)))
  handle(IPC.analyticsRefresh, (u, id: string) => refreshTarget(u, String(id)))
  handle(IPC.analyticsCheckDay, (u, day: { day: string; from: number; to: number; force?: boolean; platforms?: Platform[] }) => checkDay(u, day || { day: '', from: 0, to: 0 }))
  handle(IPC.analyticsCheckState, () => checkState())
  handle(IPC.analyticsEstimateDay, (u, day: { from: number; to: number }) => estimateDay(u, day || { from: 0, to: 0 }))
  handle(IPC.analyticsSettings, () => analyticsSettings())
  handle(IPC.analyticsSaveSettings, (u, settings: Partial<AnalyticsSettings>) => { requireAdmin(); return saveAnalyticsSettings(u, settings || {}) })
  handle(IPC.showFile, (_u, path: string) => { if (savedFiles.has(String(path))) shell.showItemInFolder(String(path)) })

  // ---- jobs ----
  handle(IPC.jobsRun, (u, request: JobRequest) => {
    if (!request || !UI_JOBS.includes(request.kind) || !isPlatform(request.platform)) return { ok: false, jobId: '', error: 'Not allowed.', code: 'BAD_INPUT' }
    if (request.projectId && !projectFor(u, String(request.projectId))) return { ok: false, jobId: '', error: 'That project does not exist or is not yours.', code: 'BAD_INPUT' }
    return jobQueue().enqueue({ kind: request.kind, platform: request.platform, args: request.args || {}, label: request.label, projectId: request.projectId || undefined, userId: u.id })
  })
  handle(IPC.writeLimits, () => writeLimitsStatus(db()))
  handle(IPC.jobsList, (u) => {
    const names = u.role === 'admin' ? new Map(listUserRows(db()).map((r) => [r.id, r.name])) : null
    return jobQueue().list(jobVisible(u)).map((j) => (names && j.userId ? { ...j, userName: names.get(j.userId) } : j))
  })
  handle(IPC.jobsCancel, (u, id: string) => {
    const job = jobQueue().get(String(id))
    return !!job && jobVisible(u)(job) && jobQueue().cancel(job.id)
  })
  handle(IPC.activityList, (u) => recentActivity(db(), { userId: u.role === 'admin' ? undefined : u.id, limit: 300 }))

  // ---- Reddit posts (published by the person in Chrome) ----
  const ownDraft = (u: PublicUser, id: string): boolean => { const p = redditPosts().get(String(id)); return !!p && redditVisible(u)(p) }
  const notYours = { ok: false, error: 'That draft does not exist or is not yours.' } as const
  handle(IPC.redditList, (u) => redditPosts().list(redditVisible(u)))
  handle(IPC.redditOpenDraft, (u, draft: RedditDraft) => {
    if (draft?.projectId && !projectFor(u, String(draft.projectId))) return { ok: false, error: 'That project does not exist or is not yours.' }
    // Started from an AI draft: kept for reports, only if it is this person's own post draft.
    const s = draft?.aiSuggestionId ? getSuggestion(db(), String(draft.aiSuggestionId)) : undefined
    const aiSuggestionId = s && s.kind === 'post_draft' && s.user_id === u.id ? s.id : undefined
    const allowed = checkWriteLimit(db(), 'reddit', 'post')
    if (!allowed.ok) return allowed
    return redditPosts().openDraft({ ...(draft || ({} as RedditDraft)), aiSuggestionId }, u.id)
  })
  handle(IPC.redditMarkPosted, (u, id: string) => (ownDraft(u, id) ? redditPosts().markPosted(String(id)) : notYours))
  // Copy & open (D11): the person posted it on Reddit and marks it posted here.
  handle(IPC.redditMarkedByHand, async (u, input: RedditDraft & { link?: string; copiedAt?: number }) => {
    if (input?.projectId && !projectFor(u, String(input.projectId))) return { ok: false, error: 'That project does not exist or is not yours.' }
    const s = input?.aiSuggestionId ? getSuggestion(db(), String(input.aiSuggestionId)) : undefined
    const aiSuggestionId = s && s.kind === 'post_draft' && s.user_id === u.id ? s.id : undefined
    const link = String(input?.link || '').trim()
    return redditPosts().markedByHand({ ...(input || ({} as RedditDraft)), aiSuggestionId, link: link ? await expandLink(link) : '' }, u.id)
  })
  handle(IPC.redditCancel, (u, id: string) => (ownDraft(u, id) ? redditPosts().cancel(String(id)) : notYours))
  handle(IPC.redditSubmitUrl, (u, id: string, url: string) => (ownDraft(u, id) ? redditPosts().setUrl(String(id), String(url || '')) : notYours))
  handle(IPC.redditRecheck, (u, id: string) => (ownDraft(u, id) ? redditPosts().recheck(String(id)) : notYours))

  // ---- system ----
  // Confirmations are shown by the main process: the page's window.confirm()
  // did not reliably return "OK" in the POC.
  ipcMain.handle(IPC.confirm, async (_e, message: string, detail?: string) => {
    const win = getWindow()
    const options = { type: 'question' as const, buttons: ['Cancel', 'OK'], defaultId: 1, cancelId: 0, message: String(message), detail: detail ? String(detail) : undefined }
    const { response } = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    return response === 1
  })
  ipcMain.handle(IPC.openExternal, (_e, url: string) => {
    try { const u = new URL(url); if (['https:', 'http:'].includes(u.protocol)) shell.openExternal(u.toString()) } catch { /* ignore */ }
  })
  // Plain text and HTML: rich editors (LinkedIn, Reddit) keep the paragraphs from the HTML.
  handle(IPC.copy, async (_u, text: string) => { const t = String(text || ''); await clipboard.write([new ClipboardItem({ 'text/plain': t, 'text/html': textToHtml(t) })]) })
  handle(IPC.info, async (): Promise<SystemInfo> => {
    const chrome = await locateChrome()
    return { version: app.getVersion(), electron: process.versions.electron, chrome: chrome ? { found: true, path: chrome.replace(/\/Contents\/MacOS\/.*$/, '') } : { found: false }, dataDir: app.getPath('userData') }
  })
  handle(IPC.revealData, () => { requireAdmin(); shell.openPath(app.getPath('userData')) })
  // Logs carry everyone's search terms: administrators only.
  handle(IPC.logs, (u) => (u.role === 'admin' ? recentLogs() : []))
  // Appearance works on the sign-in screen too.
  ipcMain.handle(IPC.getTheme, () => getTheme())
  ipcMain.handle(IPC.setTheme, (_e, theme: ThemeSource) => setTheme(theme))
}

export { AuthError }
