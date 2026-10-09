import { ChevronsUpDown, FolderKanban } from 'lucide-react'
import { useStore } from '../lib/store'

// The project the Inbox and Compose work in.
export function ProjectSwitcher({ onManage }: { onManage(): void }) {
  const { projects, currentProject, setCurrentProject, auth } = useStore()
  if (!projects.length) {
    return (
      <button onClick={onManage} title="Create your first project" className="flex w-full items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-300 px-2.5 py-2 text-left text-[12.5px] text-zinc-500 hover:border-indigo-400 hover:text-indigo-600 min-[1180px]:justify-start dark:border-zinc-700" data-project-switcher>
        <FolderKanban className="size-4 shrink-0" /><span className="hidden min-[1180px]:inline">Create your first project</span>
      </button>
    )
  }
  return (
    <label className="relative block" title={`Current project: ${currentProject?.name || 'none'}`}>
      <span className="mb-1 hidden px-1 text-[10.5px] font-semibold uppercase tracking-wide text-zinc-400 min-[1180px]:block">Project</span>
      {/* Icon rail: the project's initial; the transparent select on top still opens the list. */}
      <span className="flex h-9 items-center justify-center rounded-lg border border-zinc-200 bg-white text-[13px] font-semibold text-indigo-700 shadow-sm min-[1180px]:hidden dark:border-zinc-700 dark:bg-zinc-900 dark:text-indigo-300">{currentProject?.name.slice(0, 1).toUpperCase() || '?'}</span>
      <select
        value={currentProject?.id || ''} onChange={(e) => setCurrentProject(e.target.value || null)} data-project-switcher
        className="absolute inset-0 w-full appearance-none truncate rounded-lg opacity-0 min-[1180px]:static min-[1180px]:opacity-100 border border-zinc-200 bg-white py-2 pl-2.5 pr-8 text-[13px] font-medium shadow-sm outline-none focus:border-indigo-500 dark:border-zinc-700 dark:bg-zinc-900"
      >
        {!currentProject && <option value="">Choose a project…</option>}
        {projects.map((p) => <option key={p.id} value={p.id}>{p.name}{auth?.user?.role === 'admin' && p.userId !== auth.user.id && p.ownerName ? ` (${p.ownerName})` : ''}</option>)}
      </select>
      <ChevronsUpDown className="pointer-events-none absolute bottom-2.5 right-2.5 hidden size-4 text-zinc-400 min-[1180px]:block" />
    </label>
  )
}
