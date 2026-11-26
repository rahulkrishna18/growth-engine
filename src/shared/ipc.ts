// IPC channel names and the API the preload exposes as window.jsd.
import type {
  WriteLimitsStatus, AnalyticsCheckState, AnalyticsData, AnalyticsDayEstimate, AnalyticsItemDetail, AnalyticsQuery, AnalyticsSettings,
  AccountState, ActivityEntry, AiStatus, AuthState, DashboardData, FoundPost, Report, ReportFormat, ReportQuery, PostDraft, PostDraftRequest, PromotionRequest, RegenerateOptions, ReplySuggestion, DiscoveredPost, DiscoveryRun, Job, MatchRun, JobOutcome, JobRequest, LogLine, NewUserInput, Platform,
  NewsDraft, NewsRefreshResult, NewsState, PhraseRequest, PickedDocument, PostPage, StyleProfileView, PostQuery, PostStatus, Project, ProjectInput, ProjectSetupProgress, ProjectSetupResult, PublicUser, RedditDraft, RedditPost, Result, Role, SignInEvent, SystemInfo, ThemeSource,
} from './types'

export const IPC = {
  authState: 'auth:state',
  authSetup: 'auth:setup',
  authSignIn: 'auth:signIn',
  authSignUp: 'auth:signUp',
  authSignOut: 'auth:signOut',
  authChangePassword: 'auth:changePassword',
  usersList: 'users:list',
  usersCreate: 'users:create',
  usersUpdate: 'users:update',
  usersResetPassword: 'users:resetPassword',
  accountsList: 'accounts:list',
  accountsRefresh: 'accounts:refresh',
  signIn: 'accounts:signIn',
  signInFinish: 'accounts:signInFinish',
  signOut: 'accounts:signOut',
  projectsList: 'projects:list',
  projectsCreate: 'projects:create',
  projectsUpdate: 'projects:update',
  projectsDelete: 'projects:delete',
  projectsCurrent: 'projects:current',
  projectsSetCurrent: 'projects:setCurrent',
  postsQuery: 'posts:query',
  postsSetStatus: 'posts:setStatus',
  postsMarkReplied: 'posts:markReplied',
  postsUnmarkReplied: 'posts:unmarkReplied',
  composeUnmarkPosted: 'compose:unmarkPosted',
  analyticsUnmark: 'analytics:unmark',
  composeMarkPosted: 'compose:markPosted',
  composeAddLink: 'compose:addLink',
  newsState: 'news:state',
  newsSuggestTopics: 'news:suggestTopics',
  newsSetTopics: 'news:setTopics',
  newsRefresh: 'news:refresh',
  newsDismiss: 'news:dismiss',
  newsDraft: 'news:draft',
  postsSaveFound: 'posts:saveFound',
  discoveryRun: 'discovery:run',
  postsScore: 'posts:score',
  aiStatus: 'ai:status',
  aiSave: 'ai:save',
  aiTest: 'ai:test',
  aiSuggest: 'ai:suggest',
  aiRegenerate: 'ai:regenerate',
  aiVersions: 'ai:versions',
  aiDraftPost: 'ai:draftPost',
  aiSetupProject: 'ai:setupProject',
  aiSuggestPhrases: 'ai:suggestPhrases',
  aiCancelSetupProject: 'ai:cancelSetupProject',
  aiPickDocuments: 'ai:pickDocuments',
  reportsGet: 'reports:get',
  reportsExport: 'reports:export',
  dashboardGet: 'dashboard:get',
  analyticsGet: 'analytics:get',
  analyticsItem: 'analytics:item',
  analyticsRefresh: 'analytics:refresh',
  analyticsCheckDay: 'analytics:checkDay',
  analyticsCheckState: 'analytics:checkState',
  analyticsEstimateDay: 'analytics:estimateDay',
  analyticsSettings: 'analytics:settings',
  analyticsSaveSettings: 'analytics:saveSettings',
  styleGet: 'style:get',
  styleLearn: 'style:learn',
  styleAddSamples: 'style:addSamples',
  styleUpdate: 'style:update',
  styleRemove: 'style:remove',
  styleSnooze: 'style:snooze',
  jobsRun: 'jobs:run',
  jobsList: 'jobs:list',
  writeLimits: 'jobs:writeLimits',
  jobsCancel: 'jobs:cancel',
  activityList: 'activity:list',
  redditList: 'reddit:list',
  redditOpenDraft: 'reddit:openDraft',
  redditMarkPosted: 'reddit:markPosted',
  redditMarkedByHand: 'reddit:markedByHand',
  redditCancel: 'reddit:cancel',
  redditSubmitUrl: 'reddit:submitUrl',
  redditRecheck: 'reddit:recheck',
  confirm: 'system:confirm',
  openExternal: 'system:openExternal',
  copy: 'system:copy',
  info: 'system:info',
  revealData: 'system:revealData',
  logs: 'system:logs',
  getTheme: 'system:getTheme',
  setTheme: 'system:setTheme',
  showFile: 'system:showFile',
} as const

// Events pushed from main to the UI.
export const EVENTS = {
  auth: 'event:auth',
  accounts: 'event:accounts',
  signIn: 'event:signIn',
  jobs: 'event:jobs',
  reddit: 'event:reddit',
  projects: 'event:projects',
  posts: 'event:posts',
  log: 'event:log',
  analytics: 'event:analytics',
  analyticsCheck: 'event:analyticsCheck',
  projectSetup: 'event:projectSetup',
} as const
export interface EventPayloads {
  auth: AuthState
  accounts: AccountState[]
  signIn: SignInEvent
  jobs: Job
  reddit: RedditPost
  projects: null          // the list changed: fetch it again
  posts: string           // a project's inbox changed (project id)
  log: LogLine
  analytics: null          // tracked items or their numbers changed
  analyticsCheck: AnalyticsCheckState | null   // progress of a day's check
  projectSetup: ProjectSetupProgress | null    // progress of AI setup from a website (null: finished)
}

export interface JsdApi {
  auth: {
    state(): Promise<AuthState>
    setup(input: { name: string; email: string; password: string; remember?: boolean }): Promise<Result<AuthState>>
    signIn(input: { email: string; password: string; remember?: boolean }): Promise<Result<AuthState>>
    signUp(input: { name: string; email: string; password: string; remember?: boolean }): Promise<Result<AuthState>>
    signOut(): Promise<void>
    changePassword(oldPassword: string, newPassword: string): Promise<Result>
  }
  users: {
    list(): Promise<PublicUser[]>
    create(input: NewUserInput): Promise<Result<PublicUser>>
    update(id: string, patch: { name?: string; role?: Role; active?: boolean }): Promise<Result<PublicUser>>
    resetPassword(id: string, password: string): Promise<Result>
  }
  accounts: {
    list(): Promise<AccountState[]>
    refresh(platform?: Platform): Promise<void>
    signIn(platform: Platform): Promise<Result>
    finishSignIn(): Promise<void>
    signOut(platform: Platform): Promise<Result<{ removed: number }>>
  }
  projects: {
    list(): Promise<Project[]>
    create(input: ProjectInput): Promise<Result<Project>>
    update(id: string, input: ProjectInput): Promise<Result<Project>>
    remove(id: string): Promise<Result>
    current(): Promise<string | null>
    setCurrent(id: string | null): Promise<Result>
  }
  posts: {
    query(q: PostQuery): Promise<Result<PostPage>>
    setStatus(id: string, status: PostStatus): Promise<Result<DiscoveredPost>>
    // The person posted this reply themselves (copied, pasted on the site): records
    // it and marks the post commented. suggestionId: when the text started as an
    // AI suggestion (recorded with whether it was edited). commentLink: the
    // comment's own link, optional, so it is tracked by its ID at once
    markReplied(id: string, text: string, suggestionId?: string, commentLink?: string, copiedAt?: number): Promise<Result<DiscoveredPost>>
    // "Not posted after all": a reply marked posted by hand, not found on the site yet.
    unmarkReplied(commentId: string): Promise<Result>
    // The platforms' searches, then (if the project allows it) the AI's web search; new posts are scored in the background.
    discover(projectId: string, platforms?: Platform[]): Promise<Result<DiscoveryRun>>
    // Score the project's posts not scored yet against the product (up to 200 per run).
    score(projectId: string): Promise<Result<MatchRun>>
    // A Quick search result kept in a project's inbox (for AI drafts and a tracked reply).
    saveFound(projectId: string, post: FoundPost): Promise<Result<DiscoveredPost>>
  }
  jobs: {
    // Comments and posts allowed per platform today, and when the next one is.
    writeLimits(): Promise<WriteLimitsStatus>
    run<T = unknown>(request: JobRequest): Promise<JobOutcome<T>>
    list(): Promise<Job[]>
    cancel(id: string): Promise<boolean>
  }
  activity: { list(): Promise<ActivityEntry[]> }
  ai: {
    status(): Promise<AiStatus>
    save(settings: { apiKey?: string | null; model?: string | null }): Promise<Result<AiStatus>>   // administrators
    test(): Promise<{ ok: boolean; message: string }>                                              // administrators
    suggest(postId: string, promotion?: PromotionRequest): Promise<Result<ReplySuggestion>>
    regenerate(postId: string, options?: RegenerateOptions): Promise<Result<ReplySuggestion>>
    versions(postId: string): Promise<Result<ReplySuggestion[]>>
    draftPost(request: PostDraftRequest): Promise<Result<PostDraft>>
    // A new project's fields from its website and/or product documents (IDs from
    // pickDocuments), to review before saving (progress: the projectSetup event).
    setupProject(url: string, documentIds?: string[]): Promise<Result<ProjectSetupResult>>
    // Reshuffle: new search phrases for one platform, in simple words, to review before saving.
    suggestPhrases(request: PhraseRequest): Promise<Result<string[]>>
    // Product documents chosen in the file dialog (PDF, DOCX, TXT, MD); [] when cancelled.
    pickDocuments(): Promise<PickedDocument[]>
    cancelSetupProject(): Promise<void>
  }
  reports: {
    get(query: ReportQuery): Promise<Result<Report>>
    // Asks where to save; code CANCELLED when the person closes the dialog.
    export(query: ReportQuery, format: ReportFormat): Promise<Result<{ path: string; actions: number }>>
    dashboard(projectId?: string | null): Promise<Result<DashboardData>>
  }
  // Engagement on our own published posts and comments (read-only collection).
  analytics: {
    get(query: AnalyticsQuery): Promise<Result<AnalyticsData>>
    item(id: string): Promise<Result<AnalyticsItemDetail>>
    refresh(id: string): Promise<Result>            // check one item now (counts against the day's limit)
    // Check the posts and comments published that day or in the last 7 days
    // (items read in the last 30 minutes are skipped unless force); with
    // platforms, only those platforms. Runs in the background; progress
    // comes as the analyticsCheck event.
    checkDay(day: { day: string; from: number; to: number; force?: boolean; platforms?: Platform[] }): Promise<Result<AnalyticsCheckState>>
    checkState(): Promise<AnalyticsCheckState | null>
    // What Check would use for that day, per platform, and what is left today.
    estimateDay(day: { from: number; to: number }): Promise<Result<AnalyticsDayEstimate>>
    settings(): Promise<AnalyticsSettings>
    saveSettings(settings: Partial<AnalyticsSettings>): Promise<Result<AnalyticsSettings>>   // administrators
    unmark(id: string): Promise<Result>   // "Not posted after all" for an item marked posted by hand and not found
  }
  // Writing style per platform (T07): learned only when asked; fromPlatform
  // reads the latest history first (Reddit, X). Style only, never content.
  // A LinkedIn or X post published by the person (Copy & open), marked posted.
  // link: the post's own link, optional, so analytics can track it.
  compose: {
    markPosted(input: { platform: Platform; text: string; projectId?: string; suggestionId?: string; link?: string; copiedAt?: number }): Promise<Result<{ id: string; url: string | null }>>
    unmarkPosted(postId: string): Promise<Result>   // "Not posted after all" (no link, not found yet)
    // The post's link given afterwards (Compose, Analytics): tracked from the next Check.
    addLink(postId: string, link: string): Promise<Result<{ url: string }>>
  }
  // News for a project (T05): Google News for its news topics, ranked by AI;
  // only on Refresh (a refresh within 30 minutes reuses the last fetch).
  news: {
    state(projectId: string): Promise<Result<NewsState>>
    suggestTopics(projectId: string): Promise<Result<NewsState>>        // one AI request
    setTopics(projectId: string, topics: string[]): Promise<Result<NewsState>>
    refresh(projectId: string): Promise<Result<NewsRefreshResult>>
    dismiss(id: string): Promise<Result<NewsState>>
    draft(id: string, platform: Platform): Promise<Result<NewsDraft>>   // a post about the story, for Compose
  }
  style: {
    get(platform: Platform): Promise<StyleProfileView>
    learn(platform: Platform, fromPlatform?: boolean): Promise<Result<StyleProfileView>>
    addSamples(platform: Platform, text: string): Promise<Result<StyleProfileView>>   // pasted posts or comments, separated by a blank line
    update(platform: Platform, patch: { enabled?: boolean; keepHouseStyle?: boolean; description?: string }): Promise<Result<StyleProfileView>>
    remove(platform: Platform): Promise<Result<StyleProfileView>>   // the style and its samples
    snooze(platform: Platform): Promise<Result<StyleProfileView>>   // "Not now" on the refresh reminder (a week)
  }
  reddit: {
    list(): Promise<RedditPost[]>
    openDraft(draft: RedditDraft): Promise<Result<RedditPost>>
    markPosted(id: string): Promise<Result>
    // Copy & open: published on Reddit by the person, marked posted here (link optional)
    markedByHand(input: RedditDraft & { link?: string; copiedAt?: number }): Promise<Result<RedditPost>>
    cancel(id: string): Promise<Result>
    submitUrl(id: string, url: string): Promise<Result>
    recheck(id: string): Promise<Result>
  }
  system: {
    confirm(message: string, detail?: string): Promise<boolean>
    openExternal(url: string): Promise<void>
    copy(text: string): Promise<void>
    info(): Promise<SystemInfo>
    revealData(): Promise<void>
    logs(): Promise<LogLine[]>
    getTheme(): Promise<ThemeSource>
    setTheme(theme: ThemeSource): Promise<ThemeSource>
    showFile(path: string): Promise<void>   // only files this app saved in this session
  }
  on<K extends keyof EventPayloads>(event: K, listener: (payload: EventPayloads[K]) => void): () => void
}
