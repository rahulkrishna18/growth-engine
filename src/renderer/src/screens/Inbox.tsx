import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, FolderKanban, Inbox as InboxIcon, Radar, Search } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type DiscoveredPost, type DiscoveryResult, type LeftOut, type Platform, type PostAiFilter, type PostPage, type PostSort, type PostStatus } from '@shared/types'
import { PostCard } from '../components/PostCard'
import { StyleRefreshReminder } from '../components/StyleRefreshReminder'
import { Badge, Button, EmptyState, Input, Notice, PageHeader, PlatformMark, Segmented, Select, cx } from '../components/ui'
import { useStore } from '../lib/store'

type Range = 'any' | '1d' | '7d' | '30d'
const RANGE_MS: Record<Exclude<Range, 'any'>, number> = { '1d': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 }

export function Inbox({ onOpenProjects }: { onOpenProjects(): void }) {
  const { currentProject, reloadProjects } = useStore()
  const [platforms, setPlatforms] = useState<Platform[]>([])
  const [status, setStatus] = useState<PostStatus | 'all'>('new')
  // The reply just marked posted: the post leaves New, so "Not posted after all" is offered here.
  const [replied, setReplied] = useState<DiscoveredPost | null>(null)
  const [range, setRange] = useState<Range>('any')
  const [sort, setSort] = useState<PostSort>('fetched')
  const [aiFilter, setAiFilter] = useState<PostAiFilter>('any')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('') // debounced search
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [data, setData] = useState<PostPage | null>(null)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState<DiscoveryResult[] | null>(null)
  const projectId = currentProject?.id

  useEffect(() => { const t = setTimeout(() => setQuery(search), 250); return () => clearTimeout(t) }, [search])
  useEffect(() => { setPage(1) }, [platforms, status, range, sort, aiFilter, query, pageSize, projectId])
  useEffect(() => { setResults(null) }, [projectId])

  const load = useCallback(async () => {
    if (!projectId) { setData(null); return }
    const r = await window.jsd.posts.query({ projectId, platforms, status, sort, ai: aiFilter, search: query, page, pageSize, ...(range !== 'any' ? { from: Date.now() - RANGE_MS[range] } : {}) })
    if (r.ok) { setData(r.value); setError('') } else setError(r.error)
  }, [projectId, platforms, status, range, sort, aiFilter, query, page, pageSize])
  useEffect(() => { load() }, [load])
  useEffect(() => window.jsd.on('posts', (id) => { if (id === projectId) load() }), [projectId, load])

  if (!currentProject) {
    return (
      <div>
        <PageHeader title="Discovery" subtitle="Posts your projects found, ready for a reply." />
        <EmptyState icon={<FolderKanban className="size-6" />} title="Create a project to start">
          A project says what to look for on LinkedIn, Reddit and X. <button className="text-indigo-600 hover:underline" onClick={onOpenProjects}>Create one</button>.
        </EmptyState>
      </div>
    )
  }

  const runnable = PLATFORMS.filter((p) => currentProject.platforms[p].enabled && currentProject.platforms[p].searchQueries.length)
  const discover = async () => {
    setRunning(true); setResults(null); setError('')
    const r = await window.jsd.posts.discover(currentProject.id)
    setRunning(false)
    if (r.ok) setResults(r.value); else setError(r.error)
    reloadProjects()
    load()
  }
  const togglePlatform = (p: Platform): void => setPlatforms((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]))
  const pages = data ? Math.max(1, Math.ceil(data.total / data.pageSize)) : 1
  const first = data && data.total ? (data.page - 1) * data.pageSize + 1 : 0
  const last = data ? Math.min(data.total, data.page * data.pageSize) : 0

  return (
    <div>
      <PageHeader title={currentProject.name} subtitle={currentProject.description || 'Posts this project found, ready for a reply.'}
        actions={<Button icon={<Radar className="size-4" />} busy={running} disabled={!runnable.length} onClick={discover} title={runnable.length ? `Search ${runnable.map((p) => PLATFORM_LABEL[p]).join(', ')}` : 'Add search phrases in the project first'} data-discover>Find new posts</Button>} />

      <StyleRefreshReminder platforms={runnable} />
      {!runnable.length && <div className="mb-4"><Notice tone="warn" actions={<Button variant="secondary" onClick={onOpenProjects}>Edit project</Button>}>This project has no platform with search phrases yet.</Notice></div>}
      {running && <div className="mb-4"><Notice tone="busy">Searching {runnable.map((p) => PLATFORM_LABEL[p]).join(', ')}… This can take a minute or two per platform.</Notice></div>}
      {results && (
        <div className="mb-4 grid gap-2 sm:grid-cols-3" data-discovery-results>
          {results.map((r) => (
            <div key={r.platform} className={cx('flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[12.5px]', r.ok ? 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900' : 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950')}>
              <PlatformMark platform={r.platform} size="sm" />
              <div className="min-w-0">{r.ok
                ? <>
                  <div><b>{r.added} new</b> of {r.found} kept{r.updated ? ` · ${r.updated} seen before` : ''}{r.duplicates ? ` · ${r.duplicates} duplicates` : ''}</div>
                  {r.searched !== undefined && <div className="mt-0.5 text-zinc-500" data-left-out={r.platform}>{r.searched} returned by the search{r.leftOut?.total ? `; ${r.leftOut.total} left out: ${leftOutText(r.leftOut)}` : ''}</div>}
                </>
                : <span className="text-red-700 dark:text-red-300">{r.error}</span>}</div>
            </div>
          ))}
        </div>
      )}
      {results?.some(mostlyLeftOut) && (
        <div className="mb-4" data-keyword-hint>
          <Notice tone="warn" actions={<Button variant="secondary" onClick={onOpenProjects}>Edit project</Button>}>
            The project's keywords left out most of what the search returned{currentProject.matchingMode === 'strict' ? ': with Strict matching a post needs a word from every keyword box. Try Broad matching, or add more words and shorter forms to the boxes.' : '. Add more words and shorter forms to keyword box 1, or check the leave-out words.'}
          </Notice>
        </div>
      )}
      {error && <div className="mb-4"><Notice tone="bad">{error}</Notice></div>}

      <div className="sticky top-0 z-10 -mx-2 mb-4 rounded-xl bg-zinc-50/90 px-2 py-2 backdrop-blur dark:bg-zinc-950/90">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 size-4 text-zinc-400" />
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search posts, authors, communities" className="pl-8" data-inbox-search />
          </div>
          <Select value={range} onChange={(e) => setRange(e.target.value as Range)} className="w-36" title="Found within">
            <option value="any">Any time</option><option value="1d">Last 24 hours</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option>
          </Select>
          <Select value={sort} onChange={(e) => setSort(e.target.value as PostSort)} className="w-44" title="Sort" data-inbox-sort>
            <option value="fetched">Newest found</option><option value="posted">Newest posted</option><option value="engagement">Most engagement</option><option value="fit">Best fit (AI)</option>
          </Select>
          <Select value={aiFilter} onChange={(e) => setAiFilter(e.target.value as PostAiFilter)} className="w-48" title="AI drafts and fit" data-inbox-ai>
            <option value="any">Any AI status</option><option value="drafted">With an AI draft</option><option value="not_drafted">Without an AI draft</option>
            <option value="strong">Strong fit</option><option value="moderate_up">Moderate or strong fit</option><option value="weak">Weak fit</option><option value="mentions">Draft mentions the project</option>
          </Select>
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          {PLATFORMS.map((p) => (
            <button key={p} onClick={() => togglePlatform(p)} data-platform-filter={p}
              className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition', platforms.includes(p) ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-400')}>
              <PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}<span className="tabular-nums text-zinc-400">{data?.byPlatform[p] ?? 0}</span>
            </button>
          ))}
          <span className="flex-1" />
          <Segmented value={status} onChange={setStatus} options={[
            { value: 'new', label: <>New <span className="tabular-nums text-zinc-400">{data?.byStatus.new ?? 0}</span></> },
            { value: 'commented', label: <>Commented <span className="tabular-nums text-zinc-400">{data?.byStatus.commented ?? 0}</span></> },
            { value: 'dismissed', label: <>Dismissed <span className="tabular-nums text-zinc-400">{data?.byStatus.dismissed ?? 0}</span></> },
            { value: 'all', label: 'All' },
          ]} />
        </div>
      </div>

      {data && data.total === 0 && (
        <EmptyState icon={<InboxIcon className="size-6" />} title={query || platforms.length || range !== 'any' || aiFilter !== 'any' || status !== 'new' ? 'Nothing matches these filters' : 'No new posts'}>
          {query || platforms.length || range !== 'any' || aiFilter !== 'any' || status !== 'new' ? 'Change the search or filters above.' : 'Use “Find new posts” to search the platforms this project is set up for.'}
        </EmptyState>
      )}
      {replied && (() => {
        const c = replied.myComments.find((m) => m.undoable)
        return c ? (
          <div className="mb-4" data-inbox-replied>
            <Notice tone="ok" actions={<>
              <Button variant="secondary" onClick={async () => {
                if (!await window.jsd.system.confirm('Not posted after all?', 'The reply is taken back: it no longer counts in Reports and Analytics, and the post is back in New.')) return
                const r = await window.jsd.posts.unmarkReplied(c.id)
                if (r.ok) { setReplied(null); load(); reloadProjects() } else setError(r.error)
              }} data-inbox-not-posted>Not posted after all</Button>
              <Button variant="ghost" onClick={() => setReplied(null)} aria-label="Close">OK</Button>
            </>}>Marked as replied on {PLATFORM_LABEL[replied.platform]}: “{replied.title || replied.body.slice(0, 60)}”. It moved to Replied.</Notice>
          </div>
        ) : null
      })()}
      <div className="grid grid-cols-1 gap-4" data-inbox-list>
        {data?.items.map((post) => (
          <PostCard key={post.id} post={post} onStatus={async (s) => { const r = await window.jsd.posts.setStatus(post.id, s); if (r.ok) { load(); reloadProjects() } }} onReplied={setReplied} />
        ))}
      </div>

      {data && data.total > 0 && (
        <div className="mt-6 flex flex-wrap items-center justify-between gap-3 text-[12.5px] text-zinc-500" data-pagination>
          <span data-page-info>{first}–{last} of {data.total}</span>
          <div className="flex items-center gap-2">
            <Select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="w-28">
              {[10, 20, 50].map((n) => <option key={n} value={n}>{n} per page</option>)}
            </Select>
            <Button variant="secondary" icon={<ChevronLeft className="size-4" />} disabled={data.page <= 1} onClick={() => setPage(data.page - 1)} data-prev-page>Previous</Button>
            <Badge tone="neutral" icon={false}>Page {data.page} of {pages}</Badge>
            <Button variant="secondary" disabled={data.page >= pages} onClick={() => setPage(data.page + 1)} data-next-page>Next <ChevronRight className="size-4" /></Button>
          </div>
        </div>
      )}
    </div>
  )
}

// "51 missing a word from box 1, 38 from box 2, 9 leave-out words"
function leftOutText(l: LeftOut): string {
  const parts = l.byBox.map((n, i) => (n ? `${n} ${i === l.byBox.findIndex(Boolean) ? 'missing a word from ' : 'from '}box ${i + 1}` : '')).filter(Boolean)
  if (l.excluded) parts.push(`${l.excluded} with a leave-out word`)
  if (l.other) parts.push(`${l.other} other`)
  return parts.join(', ')
}
// Enough posts to judge, and the keywords kept under a fifth of them.
const mostlyLeftOut = (r: DiscoveryResult): boolean => r.ok && r.searched !== undefined && r.searched >= 10 && (r.leftOut?.total ?? 0) >= r.searched * 0.8
