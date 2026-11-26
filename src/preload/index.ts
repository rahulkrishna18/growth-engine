// The only bridge between the UI and the app. No Node access in the page.
import { contextBridge, ipcRenderer } from 'electron'
import { EVENTS, IPC, type JsdApi } from '@shared/ipc'

// Typed by JsdApi; the main process checks every argument.
const call = (channel: string, ...args: unknown[]): Promise<never> => ipcRenderer.invoke(channel, ...args) as Promise<never>

const api: JsdApi = {
  auth: {
    state: () => call(IPC.authState),
    setup: (input) => call(IPC.authSetup, input),
    signIn: (input) => call(IPC.authSignIn, input),
    signUp: (input) => call(IPC.authSignUp, input),
    signOut: () => call(IPC.authSignOut),
    changePassword: (oldPassword, newPassword) => call(IPC.authChangePassword, oldPassword, newPassword),
  },
  users: {
    list: () => call(IPC.usersList),
    create: (input) => call(IPC.usersCreate, input),
    update: (id, patch) => call(IPC.usersUpdate, id, patch),
    resetPassword: (id, password) => call(IPC.usersResetPassword, id, password),
  },
  accounts: {
    list: () => call(IPC.accountsList),
    refresh: (platform) => call(IPC.accountsRefresh, platform),
    signIn: (platform) => call(IPC.signIn, platform),
    finishSignIn: () => call(IPC.signInFinish),
    signOut: (platform) => call(IPC.signOut, platform),
  },
  projects: {
    list: () => call(IPC.projectsList),
    create: (input) => call(IPC.projectsCreate, input),
    update: (id, input) => call(IPC.projectsUpdate, id, input),
    remove: (id) => call(IPC.projectsDelete, id),
    current: () => call(IPC.projectsCurrent),
    setCurrent: (id) => call(IPC.projectsSetCurrent, id),
  },
  posts: {
    query: (q) => call(IPC.postsQuery, q),
    setStatus: (id, status) => call(IPC.postsSetStatus, id, status),
    markReplied: (id, text, suggestionId, commentLink, copiedAt) => call(IPC.postsMarkReplied, id, text, suggestionId, commentLink, copiedAt),
    unmarkReplied: (commentId) => call(IPC.postsUnmarkReplied, commentId),
    saveFound: (projectId, post) => call(IPC.postsSaveFound, projectId, post),
    discover: (projectId, platforms) => call(IPC.discoveryRun, projectId, platforms),
    score: (projectId) => call(IPC.postsScore, projectId),
  },
  jobs: {
    writeLimits: () => call(IPC.writeLimits),
    run: (request) => call(IPC.jobsRun, request),
    list: () => call(IPC.jobsList),
    cancel: (id) => call(IPC.jobsCancel, id),
  },
  activity: { list: () => call(IPC.activityList) },
  ai: {
    status: () => call(IPC.aiStatus),
    save: (settings) => call(IPC.aiSave, settings),
    test: () => call(IPC.aiTest),
    suggest: (postId, promotion) => call(IPC.aiSuggest, postId, promotion),
    regenerate: (postId, options) => call(IPC.aiRegenerate, postId, options),
    versions: (postId) => call(IPC.aiVersions, postId),
    draftPost: (request) => call(IPC.aiDraftPost, request),
    setupProject: (url, documentIds) => call(IPC.aiSetupProject, url, documentIds),
    suggestPhrases: (request) => call(IPC.aiSuggestPhrases, request),
    pickDocuments: () => call(IPC.aiPickDocuments),
    cancelSetupProject: () => call(IPC.aiCancelSetupProject),
  },
  reports: {
    get: (query) => call(IPC.reportsGet, query),
    export: (query, format) => call(IPC.reportsExport, query, format),
    dashboard: (projectId) => call(IPC.dashboardGet, projectId ?? null),
  },
  analytics: {
    get: (query) => call(IPC.analyticsGet, query),
    item: (id) => call(IPC.analyticsItem, id),
    refresh: (id) => call(IPC.analyticsRefresh, id),
    checkDay: (day) => call(IPC.analyticsCheckDay, day),
    checkState: () => call(IPC.analyticsCheckState),
    estimateDay: (day) => call(IPC.analyticsEstimateDay, day),
    settings: () => call(IPC.analyticsSettings),
    saveSettings: (settings) => call(IPC.analyticsSaveSettings, settings),
    unmark: (id) => call(IPC.analyticsUnmark, id),
  },
  compose: {
    markPosted: (input) => call(IPC.composeMarkPosted, input),
    addLink: (postId, link) => call(IPC.composeAddLink, postId, link),
    unmarkPosted: (postId) => call(IPC.composeUnmarkPosted, postId),
  },
  news: {
    state: (projectId) => call(IPC.newsState, projectId),
    suggestTopics: (projectId) => call(IPC.newsSuggestTopics, projectId),
    setTopics: (projectId, topics) => call(IPC.newsSetTopics, projectId, topics),
    refresh: (projectId) => call(IPC.newsRefresh, projectId),
    dismiss: (id) => call(IPC.newsDismiss, id),
    draft: (id, platform) => call(IPC.newsDraft, id, platform),
  },
  style: {
    get: (platform) => call(IPC.styleGet, platform),
    learn: (platform, fromPlatform) => call(IPC.styleLearn, platform, fromPlatform),
    addSamples: (platform, text) => call(IPC.styleAddSamples, platform, text),
    update: (platform, patch) => call(IPC.styleUpdate, platform, patch),
    remove: (platform) => call(IPC.styleRemove, platform),
    snooze: (platform) => call(IPC.styleSnooze, platform),
  },
  reddit: {
    list: () => call(IPC.redditList),
    openDraft: (draft) => call(IPC.redditOpenDraft, draft),
    markPosted: (id) => call(IPC.redditMarkPosted, id),
    markedByHand: (input) => call(IPC.redditMarkedByHand, input),
    cancel: (id) => call(IPC.redditCancel, id),
    submitUrl: (id, url) => call(IPC.redditSubmitUrl, id, url),
    recheck: (id) => call(IPC.redditRecheck, id),
  },
  system: {
    confirm: (message, detail) => call(IPC.confirm, message, detail),
    openExternal: (url) => call(IPC.openExternal, url),
    copy: (text) => call(IPC.copy, text),
    info: () => call(IPC.info),
    revealData: () => call(IPC.revealData),
    logs: () => call(IPC.logs),
    getTheme: () => call(IPC.getTheme),
    setTheme: (theme) => call(IPC.setTheme, theme),
    showFile: (path) => call(IPC.showFile, path),
  },
  on: (event, listener) => {
    const channel = EVENTS[event]
    const handler = (_e: Electron.IpcRendererEvent, payload: Parameters<typeof listener>[0]): void => listener(payload)
    ipcRenderer.on(channel, handler)
    return () => { ipcRenderer.removeListener(channel, handler) }
  },
}

contextBridge.exposeInMainWorld('jsd', api)
