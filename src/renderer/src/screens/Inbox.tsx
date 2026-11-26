import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, FolderKanban, Globe, Inbox as InboxIcon, Radar, Search, Sparkles } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, MODERATE_MATCH, STRONG_MATCH, type DiscoveredPost, type DiscoveryResult, type DiscoveryRun, type EmptyPhrase, type LeftOut, type Platform, type PostAiFilter, type PostMatchFilter, type PostPage, type PostSort, type PostStatus } from '@shared/types'
import { PostCard } from '../components/PostCard'
import { StyleRefreshReminder } from '../components/StyleRefreshReminder'
import { Badge, Button, EmptyState, Input, Notice, PageHeader, PlatformMark, Segmented, Select, cx } from '../components/ui'
import { useStore } from '../lib/store'

type Range = 'any' | '1d' | '7d' | '30d'
const RANGE_MS: Record<Exclude<Range, 'any'>, number> = { '1d': 86_400_000, '7d': 7 * 86_400_000, '30d': 30 * 86_400_000 }

export function Inbox({ onOpenProjects }: { onOpenProjects(): void }) {
  const { currentProject, reloadProjects, ai } = useStore()
  const [platforms, setPlatforms] = useState<Platform[]>([])
  const [status, setStatus] = useState<PostStatus | 'all'>('new')
  const [range, setRange] = useState<Range>('any')
  const [sort, setSort] = useState<PostSort>('fetched')
  const [aiFilter, setAiFilter] = useState<PostAiFilter>('any')
  // Strong matches and posts not scored yet; low matches one click away (T02).
  // Strong matches by default (Rahul 18 Nov); without AI nothing is scored, so every post.
  const [match, setMatch] = useState<PostMatchFilter>(ai?.configured === false ? 'all' : 'strong')
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('') // debounced search
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)
  const [data, setData] = useState<PostPage | null>(null)
  const [error, setError] = useState('')
  const [running, setRunning] = useState(false)
  const [results, setResults] = useState<DiscoveryRun | null>(null)
  const [scoreError, setScoreError] = useState('')
  const projectId = currentProject?.id

  useEffect(() => { const t = setTimeout(() => setQuery(search), 250); return () => clearTimeout(t) }, [search])
  useEffect(() => { setPage(1) }, [platforms, status, range, sort, aiFilter, match, query, pageSize, projectId])
  useEffect(() => { setResults(null); setScoreError('') }, [projectId])

  const load = useCallback(async () => {
    if (!projectId) { setData(null); return }
    const r = await window.jsd.posts.query({ projectId, platforms, status, sort, ai: aiFilter, match, search: query, page, pageSize, ...(range !== 'any' ? { from: Date.now() - RANGE_MS[range] } : {}) })
    if (r.ok) { setData(r.value); setError('') } else setError(r.error)
  }, [projectId, platforms, status, range, sort, aiFilter, match, query, page, pageSize])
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
  const score = async () => {
    setScoreError('')
    const r = await window.jsd.posts.score(currentProject.id)
    if (!r.ok) setScoreError(r.error)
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
          {results.platforms.map((r) => (
            <div key={r.platform} className={cx('flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[12.5px]', r.ok ? 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900' : 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950')}>
              <PlatformMark platform={r.platform} size="sm" />
              <div className="min-w-0">{r.ok
                ? <>
                  <div><b>{r.added} new</b> of {r.found} kept{r.updated ? ` · ${r.updated} seen before` : ''}{r.duplicates ? ` · ${r.duplicates} duplicates` : ''}</div>
                  {r.searched !== undefined && <div className="mt-0.5 text-zinc-500" data-left-out={r.platform}>{r.searched} returned by the search{r.leftOut?.total ? `; ${r.leftOut.total} left out: ${leftOutText(r.leftOut)}` : ''}</div>}
                  {r.emptyPhrases?.length ? <EmptyPhrases platform={r.platform} items={r.emptyPhrases} /> : null}
                </>
                : <span className="text-red-700 dark:text-red-300">{r.error}</span>}</div>
            </div>
          ))}
          {results.web && (
            <div className={cx('flex items-start gap-2 rounded-lg border px-3 py-2.5 text-[12.5px]', results.web.ok ? 'border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900' : 'border-red-200 bg-red-50 dark:border-red-900 dark:bg-red-950')} data-web-result>
              <Globe className="mt-0.5 size-4 shrink-0 text-zinc-500" />
              <div className="min-w-0">{results.web.ok
                ? <><div><b>{results.web.added} new</b> of {results.web.found} found on the web</div><div className="mt-0.5 text-zinc-500">AI web search on LinkedIn and X · {results.web.searches} {results.web.searches === 1 ? 'search' : 'searches'}</div>
                  {!!results.web.queries?.length && <div className="mt-1 text-zinc-500" data-web-queries>Searched: {results.web.queries.map((q) => `“${q.query}” (${q.results})`).join(', ')}</div>}</>
                : <span className="text-red-700 dark:text-red-300">Web search: {results.web.error}</span>}</div>
            </div>
          )}
        </div>
      )}
      {currentProject.matchingMode !== 'ai' && results?.platforms.some(mostlyLeftOut) && (
        <div className="mb-4" data-keyword-hint>
          <Notice tone="warn" actions={<Button variant="secondary" onClick={onOpenProjects}>Edit project</Button>}>
            The project's keywords left out most of what the search returned{currentProject.matchingMode === 'strict' ? ': with Strict matching a post needs a word from every keyword box. Try Broad matching, or add more words and shorter forms to the boxes.' : '. Add more words and shorter forms to keyword box 1, or check the leave-out words.'}
          </Notice>
        </div>
      )}
      {error && <div className="mb-4"><Notice tone="bad">{error}</Notice></div>}
      {data?.scoring && <div className="mb-4" data-match-scoring><Notice tone="busy">Scoring posts against {currentProject.name}…{data.scoringProgress ? ` ${data.scoringProgress.scored} of ${data.scoringProgress.total} scored.` : ''} Strong matches appear as they are scored.</Notice></div>}
      {data && !data.scoring && data.byMatch.unscored > 0 && (
        <div className="mb-4" data-match-unscored>
          {ai?.configured
            ? <Notice tone="warn" actions={<Button variant="secondary" icon={<Sparkles className="size-4" />} onClick={score} data-match-score>Score {data.byMatch.unscored}</Button>}>
              {data.scoringError ? <>Scoring stopped: {data.scoringError} </> : null}{data.byMatch.unscored} {data.byMatch.unscored === 1 ? 'post is' : 'posts are'} not scored against the product yet. Until then {data.byMatch.unscored === 1 ? 'it is' : 'they are'} under “Not scored yet”, not with the strong matches. Scoring uses AI credit: one request per 25 posts.
            </Notice>
            : <Notice tone="warn">AI is not set up, so posts are not scored against the product and all of them show. An administrator can add the API key in Settings → AI.</Notice>}
        </div>
      )}
      {scoreError && <div className="mb-4"><Notice tone="bad">{scoreError}</Notice></div>}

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
            <option value="fetched">Newest found</option><option value="posted">Newest posted</option><option value="engagement">Most engagement</option><option value="fit">Best match (AI)</option>
          </Select>
          <Select value={match} onChange={(e) => setMatch(e.target.value as PostMatchFilter)} className="w-56" title={`Match with the product, scored by AI: strong ${STRONG_MATCH}+, moderate ${MODERATE_MATCH}–${STRONG_MATCH - 1}, weak below ${MODERATE_MATCH}`} data-inbox-match>
            <option value="strong">Strong match ({data?.byMatch.strong ?? 0})</option>
            <option value="moderate">Moderate match ({data?.byMatch.moderate ?? 0})</option>
            <option value="weak">Weak match ({data?.byMatch.weak ?? 0})</option>
            <option value="unscored">Not scored yet ({data?.byMatch.unscored ?? 0})</option>
            <option value="all">Any match</option>
          </Select>
          <Select value={aiFilter} onChange={(e) => setAiFilter(e.target.value as PostAiFilter)} className="w-48" title="AI reply drafts" data-inbox-ai>
            <option value="any">Any AI draft status</option><option value="drafted">With an AI draft</option><option value="not_drafted">Without an AI draft</option>
            <option value="mentions">Draft mentions the project</option>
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
        <EmptyState icon={<InboxIcon className="size-6" />} title={query || platforms.length || range !== 'any' || aiFilter !== 'any' || match !== 'strong' || status !== 'new' ? 'Nothing matches these filters' : data.byMatch.moderate + data.byMatch.weak + data.byMatch.unscored ? 'No strong matches' : 'No new posts'}>
          {query || platforms.length || range !== 'any' || aiFilter !== 'any' || match !== 'strong' || status !== 'new' ? 'Change the search or filters above.' : data.byMatch.moderate + data.byMatch.weak + data.byMatch.unscored ? `The posts found so far are ${data.byMatch.unscored ? 'not scored yet, or ' : ''}moderate or weak matches for the product.` : 'Use “Find new posts” to search the platforms this project is set up for.'}
        </EmptyState>
      )}
      <div className="grid grid-cols-1 gap-4" data-inbox-list>
        {data?.items.map((post) => (
          <PostCard key={post.id} post={post} onStatus={async (s) => { const r = await window.jsd.posts.setStatus(post.id, s); if (r.ok) { load(); reloadProjects() } }} />
        ))}
      </div>

      {match === 'strong' && data && data.byMatch.moderate + data.byMatch.weak + data.byMatch.unscored > 0 && (
        <div className="mt-4 text-center text-[12.5px] text-zinc-500" data-low-hidden>
          Not shown: {[data.byMatch.moderate && `${data.byMatch.moderate} moderate`, data.byMatch.weak && `${data.byMatch.weak} weak`, data.byMatch.unscored && `${data.byMatch.unscored} not scored yet`].filter(Boolean).join(', ')}.
          {data.byMatch.moderate > 0 && <> <button className="text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => setMatch('moderate')} data-show-moderate>Show moderate</button></>}
          {data.byMatch.weak > 0 && <> <button className="text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => setMatch('weak')} data-show-weak>Show weak</button></>}
          {data.byMatch.unscored > 0 && <> <button className="text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => setMatch('unscored')} data-show-unscored>Show not scored</button></>}
        </div>
      )}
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
// X phrases with no posts: X's own "No results" means the phrase is too narrow;
// an error, sign-in page or empty page means X did not search (often a limit).
function EmptyPhrases({ platform, items }: { platform: Platform; items: EmptyPhrase[] }) {
  const list = (e: EmptyPhrase[]) => e.map((x) => `"${x.phrase}"`).join(', ')
  const none = items.filter((e) => e.shown === 'no_results')
  const blocked = items.filter((e) => e.shown !== 'no_results')
  const signedOut = blocked.some((e) => e.shown === 'signed_out')
  return (
    <div className="mt-1 space-y-0.5 text-zinc-500" data-empty-phrases={platform}>
      {none.length > 0 && <div data-empty-none>No posts this week for {list(none)}. Shorter phrases find more on {PLATFORM_LABEL[platform]}: Projects → {PLATFORM_LABEL[platform]} → Reshuffle.</div>}
      {blocked.length > 0 && <div className="text-amber-700 dark:text-amber-300" data-empty-blocked>{PLATFORM_LABEL[platform]} showed {signedOut ? 'its sign-in page' : 'no results page at all'} for {list(blocked)}{signedOut ? ': reconnect it in Accounts.' : ': it may be limiting searches. Try again later.'}</div>}
    </div>
  )
}
// Enough posts to judge, and the keywords kept under a fifth of them.
const mostlyLeftOut = (r: DiscoveryResult): boolean => r.ok && r.searched !== undefined && r.searched >= 10 && (r.leftOut?.total ?? 0) >= r.searched * 0.8
