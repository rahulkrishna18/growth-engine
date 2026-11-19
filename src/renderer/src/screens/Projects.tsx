import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, FileText, FolderKanban, Globe, Inbox as InboxIcon, Paperclip, Pencil, Plus, Shuffle, Sparkles, Trash2, Undo2, X } from 'lucide-react'
import { MAX_POSTS_PER_PHRASE, MAX_SEARCH_PHRASES, NEW_PROJECT_FILTERS, PLATFORMS, PLATFORM_LABEL, type PickedDocument, type Platform, type Project, type ProjectInput, type ProjectPlatform, type ProjectSetupProgress, type ProjectSetupResult } from '@shared/types'
import { searchSetupError } from '@shared/project-rules'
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
          A project holds the search phrases and keywords for one product or topic. Its Discovery collects the posts it finds.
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
              <Button variant="secondary" icon={<InboxIcon className="size-4" />} onClick={() => { setCurrentProject(p.id); onOpenInbox() }}>Open Discovery</Button>
            </div>
          </Card>
        ))}
      </div>
    </div>
  )
}

// A platform is turned on by its first search phrase (see setPhrase).
const blankPlatform = (platform: Platform): ProjectPlatform => ({ platform, enabled: false, searchQueries: [], requiredKeywordGroups: [], excludeKeywords: [], filters: { ...NEW_PROJECT_FILTERS[platform] } })
const toInput = (p: Project | null): ProjectInput => p
  ? { name: p.name, description: p.description, context: p.context, brandRules: p.brandRules, matchingMode: p.matchingMode, requiredKeywordGroups: p.requiredKeywordGroups, excludeKeywords: p.excludeKeywords, autoGenerate: p.autoGenerate, webSearch: p.webSearch, platforms: p.platforms }
  : { name: '', description: '', context: '', brandRules: '', matchingMode: 'ai', requiredKeywordGroups: [], excludeKeywords: [], autoGenerate: false, webSearch: true, platforms: { linkedin: blankPlatform('linkedin'), reddit: blankPlatform('reddit'), x: blankPlatform('x') } }
// Editing text: groups are lines ("a, b, c" = any of), lists are lines or commas.
// Keyword groups: one box each, words separated by commas. Two boxes; a
// project saved earlier with more groups shows them all.
const groupsToTexts = (g: string[][]): string[] => [...g.map((x) => x.join(', ')), '', ''].slice(0, Math.max(2, g.length))
const textsToGroups = (t: string[]): string[][] => t.map((l) => l.split(',').map((s) => s.trim()).filter(Boolean)).filter((g) => g.length)
// Search phrases: a fixed set of boxes per platform.
const toPhrases = (q: string[]): string[] => [...q, ...Array<string>(MAX_SEARCH_PHRASES).fill('')].slice(0, MAX_SEARCH_PHRASES)
const phrasesOf = (p: ProjectInput['platforms']): Record<Platform, string[]> => Object.fromEntries(PLATFORMS.map((pl) => [pl, toPhrases(p[pl].searchQueries)])) as Record<Platform, string[]>
const listToText = (l: string[]): string => l.join('\n')
const textToList = (t: string): string[] => t.split(/[\n,]/).map((s) => s.trim()).filter(Boolean)

function ProjectEditor({ project, onDone }: { project: Project | null; onDone(): void }) {
  const { setCurrentProject, ai } = useStore()
  const initial = toInput(project)
  const [form, setForm] = useState<ProjectInput>(initial)
  const [groupTexts, setGroupTexts] = useState(groupsToTexts(initial.requiredKeywordGroups))
  const [excludeText, setExcludeText] = useState(listToText(initial.excludeKeywords))
  const [phrases, setPhrases] = useState<Record<Platform, string[]>>(phrasesOf(initial.platforms))
  const [tab, setTab] = useState<Platform>('reddit')
  // New projects: by AI from the product's website (the default) or its documents
  // (one or the other, so two products are never mixed), or by hand; then
  // reviewed here. Without AI set up, by hand.
  const [mode, setMode] = useState<'manual' | 'website' | 'documents'>(ai?.configured === false ? 'manual' : 'website')
  const [sources, setSources] = useState<SetupSources>({ url: '', docs: [] })   // kept for "Read again"
  const [setup, setSetup] = useState<ProjectSetupResult | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => { setError('') }, [form, phrases])
  const set = <K extends keyof ProjectInput>(key: K, value: ProjectInput[K]): void => setForm((f) => ({ ...f, [key]: value }))
  const setPlatform = (p: Platform, patch: Partial<ProjectPlatform>): void => setForm((f) => ({ ...f, platforms: { ...f.platforms, [p]: { ...f.platforms[p], ...patch } } }))
  const setFilter = (p: Platform, key: string, value: string | number): void => setPlatform(p, { filters: { ...form.platforms[p].filters, [key]: value } })

  const save = async () => {
    const input: ProjectInput = {
      ...form, requiredKeywordGroups: textsToGroups(groupTexts), excludeKeywords: textToList(excludeText),
      platforms: Object.fromEntries(PLATFORMS.map((p) => [p, { ...form.platforms[p], searchQueries: phrases[p].map((q) => q.trim()).filter(Boolean) }])) as ProjectInput['platforms'],
    }
    const missing = searchSetupError(input.platforms)
    if (missing) { setError(missing); return }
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
  const entered = !!(form.name.trim() || form.description.trim() || form.context.trim() || form.brandRules.trim() || groupTexts.some((g) => g.trim()) || excludeText.trim() || PLATFORMS.some((p) => phrases[p].some((q) => q.trim())))
  const applySetup = async (r: ProjectSetupResult) => {
    if (entered && !setup && !await window.jsd.system.confirm('Replace what you entered with the AI setup?', 'The fields are filled in by AI. You can still edit everything before saving.')) return
    const input = r.input
    setForm(input)
    setGroupTexts(groupsToTexts(input.requiredKeywordGroups))
    setExcludeText(listToText(input.excludeKeywords))
    setPhrases(phrasesOf(input.platforms))
    setSetup(r)
  }
  const note = (text: string | undefined) => setup && text ? <AiNote>{text}</AiNote> : null
  const showForm = !!project || mode === 'manual' || !!setup
  const setGroup = (i: number, text: string): void => setGroupTexts((g) => g.map((x, j) => (j === i ? text : x)))
  // The first phrase turns the platform on and removing the last turns it off; the box can still pause it.
  const setPhrase = (i: number, text: string): void => {
    const next = phrases[tab].map((x, j) => (j === i ? text : x))
    const had = phrases[tab].some((q) => q.trim()), has = next.some((q) => q.trim())
    setPhrases((q) => ({ ...q, [tab]: next }))
    if (had !== has) setPlatform(tab, { enabled: has })
  }
  const countOf = (p: Platform): number => phrases[p].filter((q) => q.trim()).length
  const filled = phrases[tab].filter((q) => q.trim()).length
  const dropped = project ? project.platforms[tab].searchQueries.length - MAX_SEARCH_PHRASES : 0 // saved before the limit
  // Reshuffle (T19): the AI suggests a fresh set of simple phrases for this
  // platform from the description and context; the old set can be put back.
  const [shuffling, setShuffling] = useState(false)
  const [shuffle, setShuffle] = useState<{ platform: Platform; before: string[]; error?: string } | null>(null)
  const reshuffle = async () => {
    const before = phrases[tab]
    setShuffling(true)
    const r = await window.jsd.ai.suggestPhrases({ platform: tab, name: form.name, description: form.description, context: form.context, current: before.map((q) => q.trim()).filter(Boolean), projectId: project?.id })
    setShuffling(false)
    if (!r.ok) { setShuffle({ platform: tab, before, error: r.error }); return }
    setPhrases((q) => ({ ...q, [tab]: toPhrases(r.value) }))
    setPlatform(tab, { enabled: true })
    setShuffle({ platform: tab, before })
  }
  const undoShuffle = () => {
    if (!shuffle) return
    setPhrases((q) => ({ ...q, [shuffle.platform]: shuffle.before }))
    setPlatform(shuffle.platform, { enabled: shuffle.before.some((q) => q.trim()) })
    setShuffle(null)
  }
  const shuffled = shuffle?.platform === tab ? shuffle : null

  return (
    <div data-project-editor>
      <button onClick={onDone} className="mb-4 inline-flex items-center gap-1.5 text-[13px] text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200"><ArrowLeft className="size-4" /> Projects</button>
      <PageHeader title={project ? `Edit ${project.name}` : 'New project'} subtitle="Discovery uses the keywords and search phrases. The context and brand rules guide AI-written replies and posts." />
      <div className="grid gap-5">
        {!project && (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <h2 className="text-[14px] font-semibold">How to set it up</h2>
                <p className="text-[12.5px] text-zinc-500">Let AI read the product's website or its documents and fill in every field for you to review, or fill them in yourself.</p>
              </div>
              <div data-setup-mode>
                <Segmented value={mode} onChange={setMode} options={[
                  { value: 'website', label: <><Globe className="size-3.5" />AI from website</> },
                  { value: 'documents', label: <><FileText className="size-3.5" />AI from documents</> },
                  { value: 'manual', label: <><Pencil className="size-3.5" />Manual setup</> },
                ]} />
              </div>
            </div>
            {mode !== 'manual' && !setup && <WebsiteSetup key={mode} source={mode} sources={sources} onSources={setSources} onResult={applySetup} />}
            {setup && (
              <div className="mt-4" data-setup-summary>
                <Notice tone="warn" actions={<Button variant="ghost" onClick={() => { setMode(setup.url ? 'website' : 'documents'); setSetup(null) }} data-setup-again>Read again</Button>}>
                  <p>Filled in from {sourcesOf(setup)}. Check every field before you create the project: replies will claim only what Context says.</p>
                  {setup.documents.some((d) => d.truncated) && <p className="mt-1" data-setup-truncated>Only the start of {setup.documents.filter((d) => d.truncated).map((d) => d.name).join(', ')} was read: it is longer than AI setup takes in one go. Add anything important from later on to Context yourself.</p>}
                  {setup.gaps.length > 0 && <>
                    <p className="mt-2 font-medium">{setup.url ? 'The website did not make clear:' : 'The documents did not make clear:'}</p>
                    <ul className="mt-1 list-disc pl-5" data-setup-gaps>{setup.gaps.map((g) => <li key={g}>{g}</li>)}</ul>
                  </>}
                </Notice>
              </div>
            )}
          </Card>
        )}
        {showForm && <>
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
          {note(setup?.notes.context)}
          <div className="grid gap-4">
            <Field label="Context" hint="audience, what it does, proof you can stand behind"><Textarea rows={setup ? 10 : 4} value={form.context} onChange={(e) => set('context', e.target.value)} data-field="context" /></Field>
            {note(setup?.notes.brandRules)}
            <Field label="Brand rules" hint="what replies must never do"><Textarea rows={setup ? 5 : 3} value={form.brandRules} onChange={(e) => set('brandRules', e.target.value)} placeholder="Never name a customer or competitor. Never invent numbers or prices." data-field="brandRules" /></Field>
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5" checked={form.autoGenerate} onChange={(e) => set('autoGenerate', e.target.checked)} data-field="autoGenerate" />
              <span>Suggest replies automatically for new posts after “Find new posts”<span className="block text-[12px] text-zinc-500">Off: suggestions only when you ask. On: up to 20 new posts per run, in the background; uses AI credit.</span></span>
            </label>
            <label className="flex items-start gap-2 text-[13px]">
              <input type="checkbox" className="mt-0.5" checked={form.webSearch} onChange={(e) => set('webSearch', e.target.checked)} data-field="webSearch" />
              <span>Also search the web with AI on “Find new posts”<span className="block text-[12px] text-zinc-500">The AI plans its own searches from the product and finds up to 15 more posts from the last 30 days on LinkedIn and X (Reddit blocks Anthropic's web search; its own search still runs). At most 5 web searches per run, about 1 US cent each, plus AI credit. Every found post gets a match score either way.</span></span>
            </label>
          </div>
        </Card>

        <Card>
          <h2 className="mb-1 text-[14px] font-semibold">Keywords</h2>
          <p className="mb-3 text-[12.5px] text-zinc-500" data-keywords-help>{form.matchingMode === 'ai'
            ? 'Optional with AI match: these words only highlight and rank posts; every post the search finds is kept and the AI decides how well it matches the product. Leave-out words still remove posts.'
            : 'Which found posts are kept. Write words and short phrases separated by commas; a post matches a box when it contains any one of them. With both boxes empty, a post needs a word from the search phrases.'}</p>
          {note(setup?.notes.keywords)}
          <div className="grid gap-4 md:grid-cols-2">
            {groupTexts.map((text, i) => (
              <Field key={i} label={i === 0 ? '1. What people call it' : i === 1 ? '2. The problem or need' : `${i + 1}. More words (added earlier)`}
                hint={i === 0 ? 'the product type or activity' : i === 1 ? 'what makes someone need it' : 'empty it to remove'}>
                <Textarea rows={2} value={text} onChange={(e) => setGroup(i, e.target.value)}
                  placeholder={i === 0 ? 'helpdesk, help desk, support desk, ticketing' : i === 1 ? 'backlog, slow replies, response time' : ''} data-field={`group-${i + 1}`} />
              </Field>
            ))}
          </div>
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <span className="text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Matching</span>
            <Segmented value={form.matchingMode} onChange={(v) => set('matchingMode', v)} options={[{ value: 'ai', label: 'AI match' }, { value: 'high_recall', label: 'Broad' }, { value: 'strict', label: 'Strict' }]} />
            <span className="text-[12px] text-zinc-500" data-matching-help>{form.matchingMode === 'ai'
              ? `Every post is kept and scored by AI against the product, whatever words it uses (more posts to score: one AI request per 25).${ai?.configured ? '' : ' AI is not set up yet, so posts stay unscored until it is.'}`
              : form.matchingMode === 'strict'
                ? `A post needs a word from ${groupTexts.length > 2 ? 'every box' : 'both boxes'}.`
                : 'A word from box 1 is enough; posts that also match the other box rank higher.'}</span>
          </div>
          <Field label="Leave out posts with" hint="commas or lines" className="mt-4"><Textarea rows={2} value={excludeText} onChange={(e) => setExcludeText(e.target.value)} placeholder="hiring, internship" data-field="exclude" /></Field>
        </Card>

        <Card>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-[14px] font-semibold">Where to look</h2>
              <p className="text-[12.5px] text-zinc-500">Add at least one search phrase for each platform you want searched.</p>
            </div>
            <Segmented value={tab} onChange={setTab} options={PLATFORMS.map((p) => ({ value: p, label: <><PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}
              <span className={cx('rounded-full px-1.5 text-[11px] tabular-nums', form.platforms[p].enabled && countOf(p) ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-300' : 'text-zinc-400')} data-tab-count={p}>{form.platforms[p].enabled ? countOf(p) : 'off'}</span></> }))} />
          </div>
          {note(setup?.notes.searchPhrases)}
          <label className="mb-3 flex items-center gap-2 text-[13px]">
            <input type="checkbox" checked={pf.enabled} onChange={(e) => setPlatform(tab, { enabled: e.target.checked })} data-field={`enabled-${tab}`} /> Search {PLATFORM_LABEL[tab]} for this project
          </label>
          <div className={cx('grid gap-4 md:grid-cols-[2fr_1fr]', !pf.enabled && 'pointer-events-none opacity-50')}>
            <div>
              <div className="mb-1.5 flex items-baseline justify-between text-[12px] font-medium text-zinc-600 dark:text-zinc-400">
                <span>Search phrases</span>
                <span className="flex items-center gap-2">
                  <span className="font-normal text-zinc-400" data-phrase-count>{filled} of {MAX_SEARCH_PHRASES}</span>
                  {ai?.configured && <Button variant="ghost" className="h-7 px-2 text-[12px]" icon={<Shuffle className="size-3.5" />} busy={shuffling} onClick={reshuffle}
                    disabled={!form.description.trim() && !form.context.trim()} title="New search phrases from the description and context, in simple words. Uses AI credit for one request." data-reshuffle>Reshuffle</Button>}
                </span>
              </div>
              <div className="grid gap-2">
                {phrases[tab].map((q, i) => (
                  <Input key={`${tab}-${i}`} value={q} onChange={(e) => setPhrase(i, e.target.value)} maxLength={240}
                    placeholder={i === 0 ? 'helpdesk software recommendation' : `Phrase ${i + 1}`} aria-label={`Search phrase ${i + 1}`} data-field={`queries-${tab}-${i + 1}`} />
                ))}
              </div>
              {shuffled && (shuffled.error
                ? <p className="mt-2 text-[12px] text-red-600" data-reshuffle-error>{shuffled.error}</p>
                : <p className="mt-2 flex items-center gap-2 text-[12px] text-zinc-500" data-reshuffled>New phrases from AI. Edit them, or
                    <button type="button" className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400" onClick={undoShuffle} data-reshuffle-undo><Undo2 className="size-3" />put the old ones back</button></p>)}
              {dropped > 0 && <p className="mt-2 text-[12px] text-amber-600" data-phrases-dropped>This project had {dropped + MAX_SEARCH_PHRASES} phrases here. Only these {MAX_SEARCH_PHRASES} are searched and kept when you save.</p>}
            </div>
            <div className="grid content-start gap-3">
              {tab === 'reddit' && <>
                <Field label="Sort"><Select value={pf.filters.sort || 'relevance'} onChange={(e) => setFilter(tab, 'sort', e.target.value)}>{['relevance', 'new', 'hot', 'top', 'comments'].map((o) => <option key={o}>{o}</option>)}</Select></Field>
                <Field label="Time"><Select value={pf.filters.time || 'week'} onChange={(e) => setFilter(tab, 'time', e.target.value)}>{['hour', 'day', 'week', 'month', 'year', 'all'].map((o) => <option key={o}>{o}</option>)}</Select></Field>
              </>}
              {tab === 'linkedin' && <Field label="Date posted"><Select value={pf.filters.datePosted || ''} onChange={(e) => setFilter(tab, 'datePosted', e.target.value)}>
                <option value="">any time</option><option value="past-24h">past 24 hours</option><option value="past-week">past week</option><option value="past-month">past month</option></Select></Field>}
              {tab === 'x' && <>
                <Field label="Order"><Select value={pf.filters.order || 'latest'} onChange={(e) => setFilter(tab, 'order', e.target.value)}><option value="latest">latest</option><option value="top">top</option></Select></Field>
                <Field label="Date posted"><Select value={pf.filters.time || 'all'} onChange={(e) => setFilter(tab, 'time', e.target.value)} data-field="time-x">
                  <option value="all">any time</option><option value="day">past 24 hours</option><option value="week">past week</option><option value="month">past month</option></Select></Field>
              </>}
              {tab !== 'linkedin' && <Field label="Posts per phrase" hint={`up to ${MAX_POSTS_PER_PHRASE}`}><Input type="number" min={1} max={MAX_POSTS_PER_PHRASE} value={Math.min(MAX_POSTS_PER_PHRASE, pf.filters.limit ?? MAX_POSTS_PER_PHRASE)} onChange={(e) => setFilter(tab, 'limit', Math.min(MAX_POSTS_PER_PHRASE, Math.max(1, Number(e.target.value) || MAX_POSTS_PER_PHRASE)))} data-field={`limit-${tab}`} /></Field>}
            </div>
          </div>
        </Card>
        </>}

        {error && <Notice tone="bad"><span data-project-error>{error}</span></Notice>}
        <div className="flex items-center gap-2">
          {project && <Button variant="danger" icon={<Trash2 className="size-4" />} onClick={remove} data-delete-project>Delete project</Button>}
          <span className="flex-1" />
          <Button variant="ghost" onClick={onDone}>Cancel</Button>
          {showForm && <Button busy={busy} onClick={save} data-save-project>{project ? 'Save changes' : 'Create project'}</Button>}
        </div>
      </div>
    </div>
  )
}

const hostOf = (url: string): string => { try { return new URL(url).hostname.replace(/^www\./, '') } catch { return url } }
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`
// "acme.com (4 pages read)" or "2 documents (Brochure.pdf, Pricing.docx)"
function sourcesOf(setup: ProjectSetupResult): ReactNode {
  return setup.url
    ? <><b>{hostOf(setup.url)}</b> ({plural(setup.pages.length, 'page', 'pages')} read)</>
    : <>{plural(setup.documents.length, 'document', 'documents')} (<b>{setup.documents.map((d) => d.name).join(', ')}</b>)</>
}
const sizeOf = (bytes: number): string => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`)
const MAX_DOCS = 5

function AiNote({ children }: { children: ReactNode }) {
  return <p className="mb-3 flex gap-1.5 rounded-md bg-indigo-50 px-2.5 py-1.5 text-[12px] text-indigo-800 dark:bg-indigo-500/10 dark:text-indigo-300" data-ai-note><Sparkles className="mt-0.5 size-3.5 shrink-0" /><span>{children}</span></p>
}

// The source step of AI setup: the website address, or product documents (one
// or the other); progress while it is read and analysed (stopped when the
// person leaves), and what went wrong. Both kept by the editor for "Read again".
interface SetupSources { url: string; docs: PickedDocument[] }
function WebsiteSetup({ source, sources, onSources, onResult }: { source: 'website' | 'documents'; sources: SetupSources; onSources(s: SetupSources): void; onResult(r: ProjectSetupResult): void }) {
  const { ai } = useStore()
  const { url, docs } = sources
  const setUrl = (u: string): void => onSources({ ...sources, url: u })
  const setDocs = (next: PickedDocument[]): void => onSources({ ...sources, docs: next })
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState<ProjectSetupProgress | null>(null)
  const [error, setError] = useState('')
  const running = useRef(false)
  useEffect(() => window.jsd.on('projectSetup', setProgress), [])
  useEffect(() => () => { if (running.current) void window.jsd.ai.cancelSetupProject() }, [])
  const noAi = ai !== null && !ai.configured
  const usable = docs.filter((d) => !d.error)
  const ready = source === 'website' ? !!url.trim() : usable.length > 0 && !docs.some((d) => d.error)
  const addDocs = async () => {
    const more = await window.jsd.ai.pickDocuments()
    if (!more.length) return
    const names = new Set(docs.map((x) => x.name))
    const next = [...docs, ...more.filter((m) => !names.has(m.name))]
    setError(next.length > MAX_DOCS ? `Add at most ${MAX_DOCS} documents.` : '')
    setDocs(next.slice(0, MAX_DOCS))
  }
  const run = async () => {
    if (!ready || busy || noAi) return
    setBusy(true); setError(''); running.current = true
    const r = source === 'website' ? await window.jsd.ai.setupProject(url.trim()) : await window.jsd.ai.setupProject('', usable.map((d) => d.id))
    running.current = false; setBusy(false)
    if (!r.ok) { if (r.code !== 'CANCELLED') setError(r.error); return }
    onResult(r.value)
  }
  const status = !progress ? (source === 'website' ? 'Opening the website…' : 'Reading the documents…')
    : progress.stage === 'reading' ? `Reading the website… ${plural(progress.pages, 'page', 'pages')} so far`
      : progress.stage === 'documents' ? `Reading ${plural(progress.documents || 0, 'document', 'documents')}…`
        : `Writing the project setup from ${progress.documents ? plural(progress.documents, 'document', 'documents') : plural(progress.pages, 'page', 'pages')}…`
  return (
    <div className="mt-4 grid gap-3" data-website-setup>
      {source === 'website'
        ? <p className="text-[12.5px] text-zinc-500">AI reads the home page and up to 7 pages it links to (features, pricing, about and similar), then fills in the description, context, brand rules, keywords and search phrases. Nothing is saved until you review it and create the project. Uses AI credit for one request.</p>
        : <p className="text-[12.5px] text-zinc-500">AI reads the product's documents (such as a brochure, product sheet or deck exported as PDF), then fills in the description, context, brand rules, keywords and search phrases. Add documents about this one product only. Only their text is read, for this setup; the files are not kept. Nothing is saved until you review it and create the project. Uses AI credit for one request.</p>}
      {noAi && <Notice tone="warn">AI is not set up yet. An administrator can add the API key in Settings → AI. Manual setup works without it.</Notice>}
      {source === 'website' ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Product website" className="min-w-[260px] flex-1">
            <Input type="url" value={url} onChange={(e) => { setUrl(e.target.value); setError('') }} onKeyDown={(e) => { if (e.key === 'Enter') void run() }}
              placeholder="https://example.com" disabled={busy} autoFocus data-setup-url />
          </Field>
          <Button icon={<Globe className="size-4" />} busy={busy} disabled={!ready || noAi} onClick={run} data-setup-run>Analyse website</Button>
          {busy && <Button variant="ghost" onClick={() => void window.jsd.ai.cancelSetupProject()} data-setup-cancel>Stop</Button>}
        </div>
      ) : <>
        <Field label="Product documents" hint={`PDF, DOCX, TXT or MD · up to ${MAX_DOCS} files, 20 MB each`}>
          <div className="grid gap-2" data-setup-docs>
            {docs.map((d) => (
              <div key={d.id} className="flex items-center gap-2 rounded-lg border border-zinc-200 px-3 py-2 text-[13px] dark:border-zinc-800" data-setup-doc={d.name}>
                <FileText className="size-4 shrink-0 text-zinc-400" />
                <span className="min-w-0 flex-1 truncate">{d.name}</span>
                {d.error ? <span className="text-[12px] text-red-600 dark:text-red-400" data-setup-doc-error>{d.error}</span> : <span className="text-[12px] text-zinc-400">{sizeOf(d.size)}</span>}
                <button type="button" disabled={busy} onClick={() => { setDocs(docs.filter((y) => y.id !== d.id)); setError('') }} className="rounded p-1 text-zinc-400 hover:text-zinc-700 disabled:opacity-50 dark:hover:text-zinc-200" title="Remove" aria-label={`Remove ${d.name}`} data-setup-doc-remove><X className="size-4" /></button>
              </div>
            ))}
            <div><Button variant="secondary" icon={<Paperclip className="size-4" />} disabled={busy || docs.length >= MAX_DOCS} onClick={addDocs} data-setup-add-docs>Add documents</Button></div>
          </div>
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon={<FileText className="size-4" />} busy={busy} disabled={!ready || noAi} onClick={run} data-setup-run>Analyse documents</Button>
          {busy && <Button variant="ghost" onClick={() => void window.jsd.ai.cancelSetupProject()} data-setup-cancel>Stop</Button>}
        </div>
      </>}
      {busy && <p className="text-[12.5px] text-zinc-500" data-setup-progress>{status} This usually takes under a minute.</p>}
      {error && <Notice tone="bad"><span data-setup-error>{error}</span></Notice>}
    </div>
  )
}
