// App state fed by the main process: who is signed in, projects, accounts,
// jobs, Reddit posts, logs. Data loads only once someone is signed in.
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { AccountState, AiStatus, AuthState, Job, LogLine, Platform, Project, RedditPost, SignInEvent, ThemeSource, WriteLimitsStatus } from '@shared/types'

interface Store {
  auth: AuthState | null              // null while loading
  setAuth(state: AuthState): void
  projects: Project[]
  currentProject: Project | null
  setCurrentProject(id: string | null): void
  reloadProjects(): Promise<void>
  accounts: Record<Platform, AccountState>
  jobs: Job[]
  reddit: RedditPost[]
  logs: LogLine[]
  signIn: SignInEvent | null
  theme: ThemeSource
  setTheme(theme: ThemeSource): void
  ai: AiStatus | null
  writeLimits: WriteLimitsStatus | null   // comments and posts allowed now, per platform
  reloadAi(): Promise<void>
}

const empty = (platform: Platform): AccountState => ({ platform, state: 'unknown', signingIn: false })
const StoreContext = createContext<Store | null>(null)

// Newest first, replacing an existing entry with the same id.
function upsert<T extends { id: string }>(list: T[], item: T, keep = 300): T[] {
  const i = list.findIndex((x) => x.id === item.id)
  if (i >= 0) { const next = [...list]; next[i] = item; return next }
  return [item, ...list].slice(0, keep)
}

export function StoreProvider({ children }: { children: ReactNode }) {
  const [auth, setAuth] = useState<AuthState | null>(null)
  const [projects, setProjects] = useState<Project[]>([])
  const [currentId, setCurrentId] = useState<string | null>(null)
  const [accounts, setAccounts] = useState<Record<Platform, AccountState>>({ linkedin: empty('linkedin'), reddit: empty('reddit'), x: empty('x') })
  const [jobs, setJobs] = useState<Job[]>([])
  const [reddit, setReddit] = useState<RedditPost[]>([])
  const [logs, setLogs] = useState<LogLine[]>([])
  const [signIn, setSignIn] = useState<SignInEvent | null>(null)
  const [theme, setThemeState] = useState<ThemeSource>('system')
  const [ai, setAi] = useState<AiStatus | null>(null)
  const [writeLimits, setWriteLimits] = useState<WriteLimitsStatus | null>(null)
  const reloadAi = useCallback(async () => { setAi(await window.jsd.ai.status()) }, [])
  const userId = auth?.user?.id ?? null

  // Sign-in state and appearance: always.
  useEffect(() => {
    const api = window.jsd
    api.auth.state().then(setAuth)
    api.system.getTheme().then(setThemeState)
    return api.on('auth', setAuth)
  }, [])

  const reloadProjects = useCallback(async () => {
    const [list, current] = await Promise.all([window.jsd.projects.list(), window.jsd.projects.current()])
    setProjects(list)
    setCurrentId(current)
  }, [])

  // Everything else: per signed-in person, cleared on sign-out.
  useEffect(() => {
    if (!userId) { setProjects([]); setCurrentId(null); setJobs([]); setReddit([]); setLogs([]); setSignIn(null); setAi(null); setWriteLimits(null); return }
    const api = window.jsd
    const setAccountList = (list: AccountState[]): void => setAccounts(Object.fromEntries(list.map((a) => [a.platform, a])) as Record<Platform, AccountState>)
    reloadProjects()
    reloadAi()
    api.accounts.list().then(setAccountList)
    api.jobs.list().then(setJobs)
    api.reddit.list().then(setReddit)
    api.system.logs().then((l) => setLogs(l.slice(-500)))
    // Posting limits: again when a job or Reddit post changes, and every 15 s for the countdowns.
    const loadLimits = (): void => { api.jobs.writeLimits().then(setWriteLimits).catch(() => {}) }
    loadLimits()
    const timer = setInterval(loadLimits, 15_000)
    const off = [
      api.on('projects', () => { reloadProjects() }),
      api.on('accounts', setAccountList),
      api.on('jobs', (job) => { setJobs((list) => upsert(list, job)); loadLimits() }),
      api.on('reddit', (post) => { setReddit((list) => upsert(list, post, 200)); loadLimits() }),
      api.on('log', (line) => setLogs((list) => [...list.slice(-499), line])),
      api.on('signIn', (e) => setSignIn(e.phase === 'closed' ? null : e)),
    ]
    return () => { off.forEach((fn) => fn()); clearInterval(timer) }
  }, [userId, reloadProjects, reloadAi])

  const setCurrentProject = useCallback((id: string | null) => {
    setCurrentId(id)
    window.jsd.projects.setCurrent(id)
  }, [])
  // The main process applies it (nativeTheme); pages then see the new prefers-color-scheme.
  const setTheme = useCallback((next: ThemeSource) => { window.jsd.system.setTheme(next).then(setThemeState) }, [])
  const currentProject = projects.find((p) => p.id === currentId) || null

  const value = useMemo(() => ({
    auth, setAuth, projects, currentProject, setCurrentProject, reloadProjects, accounts, jobs, reddit, logs, signIn, theme, setTheme, ai, reloadAi, writeLimits,
  }), [auth, projects, currentProject, setCurrentProject, reloadProjects, accounts, jobs, reddit, logs, signIn, theme, setTheme, ai, reloadAi, writeLimits])
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore(): Store {
  const store = useContext(StoreContext)
  if (!store) throw new Error('useStore outside StoreProvider')
  return store
}
