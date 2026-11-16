import { useEffect, useState, type ReactNode } from 'react'
import { Activity as ActivityIcon, BarChart3, FileBarChart, FolderKanban, Inbox as InboxIcon, LayoutDashboard, LogOut, Newspaper, Search, Settings as SettingsIcon, SquarePen, UserCog, Users } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type NewsDraft } from '@shared/types'
import { GrowthEngineLogo, GrowthEngineMark } from './components/Brand'
import { ErrorBoundary } from './components/ErrorBoundary'
import { ProjectSwitcher } from './components/ProjectSwitcher'
import { ThemeCycleButton } from './components/ThemeControl'
import { cx, PlatformMark } from './components/ui'
import { useStore } from './lib/store'
import { Accounts } from './screens/Accounts'
import { Analytics } from './screens/Analytics'
import { Activity } from './screens/Activity'
import { AuthScreen } from './screens/AuthScreens'
import { Compose } from './screens/Compose'
import { Dashboard } from './screens/Dashboard'
import { Discover } from './screens/Discover'
import { Inbox } from './screens/Inbox'
import { News } from './screens/News'
import { Projects } from './screens/Projects'
import { Reports } from './screens/Reports'
import { Settings } from './screens/Settings'
import { UsersScreen } from './screens/Users'
import { OS, thisComputer } from './lib/platform'

export type Screen = 'dashboard' | 'inbox' | 'projects' | 'compose' | 'news' | 'search' | 'analytics' | 'reports' | 'activity' | 'accounts' | 'users' | 'settings'

export function App() {
  const { auth } = useStore()
  if (!auth) return <div className="h-full" />
  if (!auth.user) return <AuthScreen key={auth.needsSetup ? 'first-run' : 'accounts'} firstRun={auth.needsSetup} />
  return <Shell />
}

function Shell() {
  const { auth, accounts, jobs, currentProject, reloadAi } = useStore()
  const user = auth!.user!
  const [screen, setScreen] = useState<Screen>('dashboard')
  const [newsDraft, setNewsDraft] = useState<NewsDraft | null>(null)   // a post drafted on News, opened in Compose
  // Settings stays mounted: fresh AI status and usage each time it is opened.
  useEffect(() => { if (screen === 'settings') reloadAi() }, [screen, reloadAi])
  const running = jobs.filter((j) => (j.status === 'running' || j.status === 'queued') && !j.background).length
  const nav: { id: Screen; label: string; icon: ReactNode; admin?: boolean }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: <LayoutDashboard className="size-4" /> },
    { id: 'inbox', label: 'Inbox', icon: <InboxIcon className="size-4" /> },
    { id: 'projects', label: 'Projects', icon: <FolderKanban className="size-4" /> },
    { id: 'compose', label: 'Compose', icon: <SquarePen className="size-4" /> },
    { id: 'news', label: 'News', icon: <Newspaper className="size-4" /> },
    { id: 'search', label: 'Quick search', icon: <Search className="size-4" /> },
    { id: 'analytics', label: 'Analytics', icon: <BarChart3 className="size-4" /> },
    { id: 'reports', label: 'Reports', icon: <FileBarChart className="size-4" /> },
    { id: 'activity', label: 'Activity', icon: <ActivityIcon className="size-4" /> },
    { id: 'accounts', label: 'Accounts', icon: <Users className="size-4" /> },
    { id: 'users', label: 'Users', icon: <UserCog className="size-4" />, admin: true },
    { id: 'settings', label: 'Settings', icon: <SettingsIcon className="size-4" /> },
  ]
  const signOut = async () => {
    if (jobs.some((j) => j.status === 'queued' && j.userId === user.id) && !await window.jsd.system.confirm('Sign out?', 'Your jobs that have not started yet will be cancelled.')) return
    await window.jsd.auth.signOut()
  }

  return (
    <div className="flex h-full">
      {/* Below 1180px wide the sidebar becomes an icon rail; labels move to tooltips. */}
      <aside className={cx('drag flex w-16 shrink-0 flex-col border-r border-zinc-200 bg-zinc-100/70 px-2 pb-3 min-[1180px]:w-60 min-[1180px]:px-3 dark:border-zinc-800 dark:bg-zinc-900/60', OS === 'mac' ? 'pt-12' : 'pt-4')} data-sidebar>
        <div className="mb-4 px-2">
          <div className="hidden min-[1180px]:block">
            <GrowthEngineLogo className="w-40" />
            <div className="mt-1.5 text-[11.5px] text-zinc-500">Social Desktop · runs on {thisComputer}</div>
          </div>
          <div className="flex justify-center min-[1180px]:hidden" title="Growth Engine"><GrowthEngineMark className="w-10" /></div>
        </div>
        <ProjectSwitcher onManage={() => setScreen('projects')} />
        <nav className="mt-4 flex flex-col gap-0.5">
          {nav.filter((n) => !n.admin || user.role === 'admin').map((n) => {
            const count = n.id === 'inbox' && currentProject ? currentProject.stats.newPosts : n.id === 'activity' ? running : 0
            return (
              <button key={n.id} data-nav={n.id} onClick={() => setScreen(n.id)} title={n.label}
                className={cx('relative flex h-8 items-center justify-center gap-2.5 rounded-md text-left text-[13px] font-medium transition min-[1180px]:justify-start min-[1180px]:px-2.5',
                  screen === n.id ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-800 dark:text-white' : 'text-zinc-600 hover:bg-zinc-200/60 dark:text-zinc-400 dark:hover:bg-zinc-800/60')}>
                {n.icon}<span className="hidden min-[1180px]:inline">{n.label}</span>
                {count > 0 && (
                  <span className={cx('absolute right-1 top-0.5 rounded-full px-1 text-[9.5px] font-semibold min-[1180px]:static min-[1180px]:ml-auto min-[1180px]:px-1.5 min-[1180px]:text-[10.5px]',
                    n.id === 'activity' ? 'bg-indigo-600 text-white' : 'bg-zinc-200 text-zinc-700 dark:bg-zinc-700 dark:text-zinc-200')}>{count}</span>
                )}
              </button>
            )
          })}
        </nav>
        <div className="mt-auto space-y-3">
          <div className="space-y-1.5 px-2">
            {PLATFORMS.map((p) => {
              const s = accounts[p].state
              const label = s === 'connected' ? 'Connected' : s === 'checking' ? 'Checking…' : s === 'unknown' ? '—' : s === 'blocked' ? 'Blocked' : 'Not connected'
              return (
                <div key={p} className="flex items-center gap-2 text-[12px] text-zinc-500" title={`${PLATFORM_LABEL[p]}: ${label}`}>
                  <PlatformMark platform={p} size="sm" />
                  <span className={cx('size-1.5 shrink-0 rounded-full', s === 'connected' ? 'bg-emerald-500' : s === 'checking' || s === 'unknown' ? 'bg-zinc-400' : 'bg-red-500')} />
                  <span className="hidden min-[1180px]:inline">{label}</span>
                </div>
              )
            })}
          </div>
          <ThemeCycleButton />
          <div className="flex flex-col items-center gap-2 rounded-lg border border-zinc-200 bg-white px-1 py-2 min-[1180px]:flex-row min-[1180px]:px-2.5 dark:border-zinc-800 dark:bg-zinc-900" data-user-menu>
            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-indigo-100 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300" title={`${user.name} · ${user.role === 'admin' ? 'Administrator' : 'Member'}`}>
              {user.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join('').toUpperCase()}
            </span>
            <div className="hidden min-w-0 flex-1 min-[1180px]:block">
              <div className="truncate text-[12.5px] font-medium" data-user-name>{user.name}</div>
              <div className="text-[11px] text-zinc-500">{user.role === 'admin' ? 'Administrator' : 'Member'}</div>
            </div>
            <button title="Sign out" onClick={signOut} data-sign-out className="rounded-md p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-800 dark:hover:bg-zinc-800 dark:hover:text-zinc-200"><LogOut className="size-4" /></button>
          </div>
        </div>
      </aside>
      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-5xl px-6 pb-16 pt-10 lg:px-8">
          {/* Screens stay mounted so search results and drafts survive switching tabs. */}
          <div hidden={screen !== 'dashboard'}><ErrorBoundary name="dashboard"><Dashboard visible={screen === 'dashboard'} onOpen={setScreen} /></ErrorBoundary></div>
          <div hidden={screen !== 'inbox'}><ErrorBoundary name="inbox"><Inbox onOpenProjects={() => setScreen('projects')} /></ErrorBoundary></div>
          <div hidden={screen !== 'projects'}><ErrorBoundary name="projects"><Projects onOpenInbox={() => setScreen('inbox')} /></ErrorBoundary></div>
          <div hidden={screen !== 'compose'}><ErrorBoundary name="compose"><Compose incoming={newsDraft} /></ErrorBoundary></div>
          <div hidden={screen !== 'news'}><ErrorBoundary name="news"><News visible={screen === 'news'} onDraft={(d) => { setNewsDraft(d); setScreen('compose') }} onOpenProjects={() => setScreen('projects')} /></ErrorBoundary></div>
          <div hidden={screen !== 'search'}><ErrorBoundary name="search"><Discover /></ErrorBoundary></div>
          <div hidden={screen !== 'analytics'}><ErrorBoundary name="analytics"><Analytics visible={screen === 'analytics'} /></ErrorBoundary></div>
          <div hidden={screen !== 'reports'}><ErrorBoundary name="reports"><Reports visible={screen === 'reports'} /></ErrorBoundary></div>
          <div hidden={screen !== 'activity'}><ErrorBoundary name="activity"><Activity /></ErrorBoundary></div>
          <div hidden={screen !== 'accounts'}><ErrorBoundary name="accounts"><Accounts /></ErrorBoundary></div>
          {/* Mounted only while open, so the list is always current. */}
          {user.role === 'admin' && screen === 'users' && <ErrorBoundary name="users"><UsersScreen /></ErrorBoundary>}
          <div hidden={screen !== 'settings'}><ErrorBoundary name="settings"><Settings /></ErrorBoundary></div>
        </div>
      </main>
    </div>
  )
}
