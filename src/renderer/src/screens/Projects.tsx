import { useEffect, useState } from 'react'
import { ArrowLeft, FolderKanban, Inbox as InboxIcon, Pencil, Plus, Trash2 } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type Platform, type Project, type ProjectInput, type ProjectPlatform } from '@shared/types'
import { Badge, Button, Card, EmptyState, Field, Input, Notice, PageHeader, PlatformMark, Segmented, Select, Textarea, cx } from '../components/ui'
import { timeAgo } from '../lib/format'
import { useStore } from '../lib/store'

export function Projects({ onOpenInbox }: { onOpenInbox(): void }) {
  const { projects, currentProject, setCurrentProject, auth } = useStore()
  const [editing, setEditing] = useState<Project | 'new' | null>(null)
  if (editing) return <ProjectEditor project={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />
  return (
    <div>
      <PageHeader title="Projects" subtitle="What to look for, where, and what the AI may say about it."
        actions={<Button icon={<Plus className="size-4" />} onClick={() => setEditing('new')} data-new-project>New project</Button>} />
      {!projects.length && (
        <EmptyState icon={<FolderKanban className="size-6" />} title="No projects yet">
          A project holds the search phrases and keywords for one product or topic. Its Inbox collects the posts it finds.
        </EmptyState>
      )}
      <div className="grid gap-4 md:grid-cols-2">
        {projects.map((p) => (
          <Card key={p.id} className={cx('flex flex-col', currentProject?.id === p.id && 'ring-2 ring-indigo-500/40')}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-[15px] font-semibold" data-project-name>{p.name}</h3>
                {auth?.user?.role === 'admin' && p.userId !== auth.user.id && <p className="text-[11.5px] text-zinc-400">Owner: {p.ownerName}</p>}
              </div>
              {currentProject?.id === p.id && <Badge tone="busy" icon={false}>Current</Badge>}
            </div>
            <p className="mt-1 line-clamp-2 text-[12.5px] text-zinc-500">{p.description || 'No description.'}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {PLATFORMS.map((pl) => {
                const c = p.platforms[pl]
                const on = c.enabled && c.searchQueries.length > 0
                return <span key={pl} className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]', on ? 'bg-zinc-100 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300' : 'text-zinc-400 line-through')}><PlatformMark platform={pl} size="sm" />{c.searchQueries.length} {c.searchQueries.length === 1 ? 'phrase' : 'phrases'}</span>
              })}
            </div>
            <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
              {[['Posts', p.stats.posts], ['New', p.stats.newPosts], ['Comments', p.stats.comments]].map(([label, n]) => (
                <div key={label} className="rounded-lg bg-zinc-50 py-2 dark:bg-zinc-950"><dd className="text-[16px] font-semibold tabular-nums">{n}</dd><dt className="text-[11px] text-zinc-500">{label}</dt></div>
              ))}
            </dl>
            <div className="mt-4 flex items-center gap-2">
              <span className="mr-auto text-[11.5px] text-zinc-400">{p.stats.lastDiscoveryAt ? `Last found ${timeAgo(p.stats.lastDiscoveryAt)}` : 'Not run yet'}</span>
              <Button variant="ghost" icon={<Pencil className="size-4" />} onClick={() => setEditing(p)} data-edit-project>Edit</Button>
              <Button variant="secondary" icon={<InboxIcon className="size-4" />} onClick={() => { setCurrentProject(p.id); onOpenInbox() }}>Open inbox</Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

const blankPlatform = (platform: Platform): ProjectPlatform => ({ platform, enabled: true, searchQueries: [], requiredKeywordGroups: [], excludeKeywords: [], filters: {} })
const toInput = (p: Project | null): ProjectInput => p
  ? { name: p.name, description: p.description, context: p.context, brandRules: p.brandRules, matchingMode: p.matchingMode, requiredKeywordGroups: p.requiredKeywordGroups, excludeKeywords: p.excludeKeywords, autoGenerate: p.autoGenerate, platforms: p.platforms }
  : { name: '', description: '', context: '', brandRules: '', matchingMode: 'strict', requiredKeywordGroups: [], excludeKeywords: [], autoGenerate: false, platforms: { linkedin: blankPlatform('linkedin'), reddit: blankPlatform('reddit'), x: blankPlatform('x') } }
// Editing text: groups are lines ("a, b, c" = any of), lists are lines or commas.
const groupsToText = (g: string[][]): string => g.map((x) => x.join(', ')).join('\n')
const textToGroups = (t: string): string[][] => t.split('\n').map((l) => l.split(',').map((s) => s.trim()).filter(Boolean)).filter((g) => g.length)
const listToText = (l: string[]): string => l.join('\n')
const textToList = (t: string): string[] => t.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)
const textToLines = (t: string): string[] => t.split('\n').map((s) => s.trim()).filter(Boolean) // phrases may contain commas

function ProjectEditor({ project, onDone }: { project: Project | null; onDone(): void }) {
  const { setCurrentProject } = useStore()
  const initial = toInput(project)
  const [form, setForm] = useState<ProjectInput>(initial)
  const [groupsText, setGroupsText] = useState(groupsToText(initial.requiredKeywordGroups))
  const [excludeText, setExcludeText] = useState(listToText(initial.excludeKeywords))
  const [queryText, setQueryText] = useState<Record<Platform, string>>(Object.fromEntries(PLATFORMS.map((p) => [p, listToText(initial.platforms[p].searchQueries)])) as Record<Platform, string>)
  const [tab, setTab] = useState<Platform>('reddit')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setError('') }, [form])
  const set = <K extends keyof ProjectInput>(key: K, value: ProjectInput[K]): void => setForm((f) => ({ ...f, [key]: value }))
  const setPlatform = (p: Platform, patch: Partial<ProjectPlatform>): void => setForm((f) => ({ ...f, platforms: { ...f.platforms, [p]: { ...f.platforms[p], ...patch } } }))
  const setFilter = (p: Platform, key: string, value: string | number): void => setPlatform(p, { filters: { ...form.platforms[p].filters, [key]: value } })

  const save = async () => {
    const input: ProjectInput = {
      ...form, requiredKeywordGroups: textToGroups(groupsText), excludeKeywords: textToList(excludeText),
      platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { ...form.platforms[p], searchQueries: textToLines(queryText[p]) }])) as ProjectInput['platforms'],
    }
    setBusy(true)
    const r = project ? await window.jsd.projects.update(project.id, input) : await window.jsd.projects.create(input)
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    if (!project) setCurrentProject(r.value.id)
    onDone()
  }
  const remove = async () => {
    if (!project || !await window.jsd.system.confirm(`Delete the project "${project.name}"?`, 'It disappears from your lists. Its posts, comments and reports are kept.')) return
    const r = await window.jsd.projects.remove(project.id)
    if (r.ok) onDone(); else setError(r.error)
  }
  const pf = form.platforms[tab]

  return (
    <div data-project-editor>
      <button onClick={onDone} className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"><ArrowLeft className="size-4" /> Projects</button>
      <PageHeader title={project ? `Edit ${project.name}` : 'New project'} subtitle="Discovery uses the keywords and search phrases. The context and brand rules guide AI-written replies and posts." />
      <div className="grid gap-5">
        <Card>
          <h2 className="mb-3 text-[14px] font-semibold">Basics</h2>
          <div className="grid gap-4">
            <Field label="Name"><Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="e.g. Helpdesk Copilot" data-field="name" /></Field>
            <Field label="Description" hint="what it is, in a sentence or two"><Textarea rows={2} value={form.description} onChange={(e) => set('description', e.target.value)} data-field="description" /></Field>
          </div>
        </Card>

        <Card>
          <h2 className="mb-1 text-[14px] font-semibold">For AI-written replies</h2>
          <p className="mb-3 text-[12.5px] text-zinc-500">The facts a reply or post may rely on; anything not written here will not be claimed.</p>
          <div className="grid gap-4">
            <Field label="Context" hint="audience, what it does, proof you can stand behind"><Textarea rows={4} value={form.context} onChange={(e) => set('context', e.target.value)} data-field="context" /></Field>
            <Field label="Brand rules" hint="what replies must never do"><Textarea rows={3} value={form.brandRules} onChange={(e) => set('brandRules', e.target.value)} placeholder="Never name a customer or competitor. Never invent numbers or prices." data-field="brandRules" /></Field>
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5" checked={form.autoGenerate} onChange={(e) => set('autoGenerate', e.target.checked)} data-field="autoGenerate" />
              <span>Suggest replies automatically for new posts after “Find new posts”<span className="block text-[12px] text-zinc-500">Off: suggestions only when you ask. On: up to 20 new posts per run, in the background; uses AI credit.</span></span>
            </label>
          </div>
        </Card>

        <Card>
          <h2 className="mb-1 text-[14px] font-semibold">Keywords</h2>
          <p className="mb-3 text-[12.5px] text-zinc-500">A post must contain a word from every group (strict), or from the first group (broad; the other groups then rank it higher). With no groups, any word of the search phrases is required.</p>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Keyword groups" hint="one group per line · commas = any of"><Textarea rows={4} value={groupsText} onChange={(e) => setGroupsText(e.target.value)} placeholder={'helpdesk, support desk, ticketing\nslow, backlog, response time'} data-field="groups" /></Field>
            <Field label="Leave out posts with" hint="lines or commas"><Textarea rows={4} value={excludeText} onChange={(e) => setExcludeText(e.target.value)} placeholder={'hiring\ninternship'} data-field="exclude" /></Field>
          </div>
          <div className="mt-4 flex items-center gap-3">
            <span className="text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Matching</span>
            <Segmented value={form.matchingMode} onChange={(v) => set('matchingMode', v)} options={[{ value: 'strict', label: 'Strict' }, { value: 'high_recall', label: 'Broad' }]} />
          </div>
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between gap-3">
            <h2 className="text-[14px] font-semibold">Where to look</h2>
            <Segmented value={tab} onChange={setTab} options={PLATFORMS.map((p) => ({ value: p, label: <><PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}</> }))} />
          </div>
          <label className="mb-3 flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={pf.enabled} onChange={(e) => setPlatform(tab, { enabled: e.target.checked })} data-field={`enabled-${tab}`} /> Search {PLATFORM_LABEL[tab]} for this project
          </label>
          <div className={cx('grid gap-4 md:grid-cols-[2fr_1fr]', !pf.enabled && 'pointer-events-none opacity-50')}>
            <Field label="Search phrases" hint="one per line"><Textarea rows={4} value={queryText[tab]} onChange={(e) => setQueryText((q) => ({ ...q, [tab]: e.target.value }))} placeholder="helpdesk software recommendation" data-field={`queries-${tab}`} /></Field>
            <div className="grid content-start gap-3">
              {tab === 'reddit' && <>
                <Field label="Sort"><Select value={pf.filters.sort || 'relevance'} onChange={(e) => setFilter(tab, 'sort', e.target.value)}>{['relevance', 'new', 'hot', 'top', 'comments'].map((o) => <option key={o}>{o}</option>)}</Select></Field>
                <Field label="Time"><Select value={pf.filters.time || 'week'} onChange={(e) => setFilter(tab, 'time', e.target.value)}>{['hour', 'day', 'week', 'month', 'year', 'all'].map((o) => <option key={o}>{o}</option>)}</Select></Field>
              </>}
              {tab === 'linkedin' && <Field label="Date posted"><Select value={pf.filters.datePosted || ''} onChange={(e) => setFilter(tab, 'datePosted', e.target.value)}>
                <option value="">any time</option><option value="past-24h">past 24 hours</option><option value="past-week">past week</option><option value="past-month">past month</option></Select></Field>}
              {tab === 'x' && <Field label="Order"><Select value={pf.filters.order || 'latest'} onChange={(e) => setFilter(tab, 'order', e.target.value)}><option value="latest">latest</option><option value="top">top</option></Select></Field>}
              {tab !== 'linkedin' && <Field label="Posts per phrase"><Input type="number" min={1} max={50} value={pf.filters.limit ?? 25} onChange={(e) => setFilter(tab, 'limit', Number(e.target.value) || 25)} /></Field>}
            </div>
          </div>
        </Card>

        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex items-center gap-2">
          {project && <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={remove} data-delete-project>Delete project</Button>}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onDone}>Cancel</Button>
          <Button busy={busy} onClick={save} data-save-project>{project ? 'Save changes' : 'Create project'}</Button>
        </div>
      </div>
    </div>
  )
}
