// IPC channel names and the API the preload exposes as window.jsd.
import type {
  AccountState, ActivityEntry, AiStatus, AuthState, DashboardData, Report, ReportFormat, ReportQuery, PostDraft, PostDraftRequest, PromotionRequest, RegenerateOptions, ReplySuggestion, DiscoveredPost, DiscoveryResult, Job, JobOutcome, JobRequest, LogLine, NewUserInput, Platform,
  PostPage, PostQuery, PostStatus, Project, ProjectInput, PublicUser, RedditDraft, RedditPost, Result, Role, SignInEvent, SystemInfo, ThemeSource,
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
  postsComment: 'posts:comment',
  discoveryRun: 'discovery:run',
  aiStatus: 'ai:status',
  aiSave: 'ai:save',
  aiTest: 'ai:test',
  aiSuggest: 'ai:suggest',
  aiRegenerate: 'ai:regenerate',
  aiVersions: 'ai:versions',
  aiDraftPost: 'ai:draftPost',
  reportsGet: 'reports:get',
  reportsExport: 'reports:export',
  dashboardGet: 'dashboard:get',
  jobsRun: 'jobs:run',
  jobsList: 'jobs:list',
  jobsCancel: 'jobs:cancel',
  activityList: 'activity:list',
  redditList: 'reddit:list',
  redditOpenDraft: 'reddit:openDraft',
  redditMarkPosted: 'reddit:markPosted',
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
    // suggestionId: when the text started as an AI suggestion (recorded with whether it was edited)
    comment(id: string, text: string, suggestionId?: string): Promise<JobOutcome<{ verified?: boolean }>>
    discover(projectId: string, platforms?: Platform[]): Promise<Result<DiscoveryResult[]>>
  }
  jobs: {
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
  }
  reports: {
    get(query: ReportQuery): Promise<Result<Report>>
    // Asks where to save; code CANCELLED when the person closes the dialog.
    export(query: ReportQuery, format: ReportFormat): Promise<Result<{ path: string; actions: number }>>
    dashboard(projectId?: string | null): Promise<Result<DashboardData>>
  }
  reddit: {
    list(): Promise<RedditPost[]>
    openDraft(draft: RedditDraft): Promise<Result<RedditPost>>
    markPosted(id: string): Promise<Result>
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
