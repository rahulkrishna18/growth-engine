// Analytics: engagement on our own published posts and comments, read on this
// computer from the connected accounts, for one day (today by default) or the
// last 7 or 30 days. Choosing a period only shows the numbers already read; nothing
// is read until the person clicks Check all (everything published then), a
// platform's Check (that platform only) or Refresh now (one item). N/A means the platform does not give
// that number (never shown as 0).
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, ExternalLink, LoaderCircle, RefreshCw } from 'lucide-react'
import {
  PLATFORMS, PLATFORM_LABEL, type AnalyticsCheckState, type AnalyticsData, type AnalyticsDayEstimate, type AnalyticsGroup, type AnalyticsItemDetail, type AnalyticsQuery,
  type EngagementItem, type EngagementKind, type Platform,
} from '@shared/types'
import { startOfDay } from '@shared/report-labels'
import { ENGAGEMENT, Legend, SERIES, Sparkline, StackBar, TrendLines, type MetricKey } from '../components/AnalyticsCharts'
import { Tile } from '../components/ReportParts'
import { Badge, Button, Card, Input, Notice, PageHeader, PlatformMark, Segmented, Select, cx } from '../components/ui'
import { timeAgo } from '../lib/format'
import { useStore } from '../lib/store'

// Days as YYYY-MM-DD in local time (the value of a date input).
const pad = (n: number): string => String(n).padStart(2, '0')
const dayOf = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const dayStart = (day: string): number => { const [y, m, d] = day.split('-').map(Number); return new Date(y, m - 1, d).getTime() }
const shiftDay = (day: string, n: number): string => dayOf(startOfDay(dayStart(day), n))
const longDate = (day: string): string => new Date(dayStart(day)).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
type Kinds = 'all' | EngagementKind
const METRICS: MetricKey[] = ['likes', 'replies', 'shares', 'views']
const COLUMN: Record<MetricKey, { label: string; hint: string }> = {
  likes: { label: 'Likes', hint: 'LinkedIn: reactions of every kind · X: likes · Reddit: score (upvotes minus downvotes; Reddit gives no separate likes)' },
  replies: { label: 'Replies', hint: 'A post: its comments · a comment: the replies to it' },
  shares: { label: 'Reposts', hint: 'LinkedIn and X: reposts · Reddit: N/A (not public)' },
  views: { label: 'Views', hint: 'X: views · LinkedIn and Reddit: N/A (not shown on the post page)' },
}
const STATE: Record<EngagementItem['state'], { text: string; tone: 'ok' | 'neutral' | 'warn' | 'bad' }> = {
  active: { text: 'Tracking', tone: 'ok' }, done: { text: 'Final', tone: 'neutral' }, gone: { text: 'Gone', tone: 'bad' }, untrackable: { text: 'Untrackable', tone: 'warn' },
}
const fmt = (n: number | null): string => (n === null ? 'N/A' : n.toLocaleString('en-US'))
const engagement = (m: { likes: number | null; replies: number | null; shares: number | null }): number => (m.likes ?? 0) + (m.replies ?? 0) + (m.shares ?? 0)
function change(now: number | null, before: number | null, than = 'the day before'): string {
  if (now === null) return 'not given by these platforms'
  if (before === null || before === now) return before === now ? `same as ${than}` : ''
  return `${now > before ? '↑' : '↓'} ${Math.abs(now - before).toLocaleString('en-US')} vs ${than}`
}

export function Analytics({ visible }: { visible: boolean }) {
  const { projects } = useStore()
  const today = dayOf(Date.now())
  const [day, setDay] = useState(today)
  // One day, or the last 7 or 30 days up to today (Last 30 days: Check also
  // refreshes the older posts and comments, Rahul 20 Nov).
  const [period, setPeriod] = useState<'day' | 'week' | 'month'>('day')
  const week = period !== 'day'
  const span = period === 'month' ? 30 : 7
  const [check, setCheck] = useState<AnalyticsCheckState | null>(null)
  const [estimate, setEstimate] = useState<AnalyticsDayEstimate | null>(null)
  const [kinds, setKinds] = useState<Kinds>('all')
  const [projectId, setProjectId] = useState('')
  const [platforms, setPlatforms] = useState<Platform[]>([])
  const [data, setData] = useState<AnalyticsData | null>(null)
  const [error, setError] = useState('')
  const [open, setOpen] = useState<string | null>(null)
  // The list of posts and comments, a page at a time (back to page 1 when the filters change).
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(20)

  const query = useMemo((): AnalyticsQuery => {
    const from = week ? dayStart(shiftDay(today, -(span - 1))) : dayStart(day)
    return {
      from, to: week ? startOfDay(dayStart(today), 1) : startOfDay(from, 1), projectId: projectId || undefined, platforms,
      kinds: kinds === 'all' ? undefined : [kinds],
    }
  }, [week, span, today, day, projectId, platforms, kinds])
  const than = week ? `the ${span} days before` : 'the day before'
  const when = week ? `in the last ${span} days` : `on ${longDate(day)}`
  const load = useCallback(async () => {
    const r = await window.jsd.analytics.get(query)
    if (r.ok) { setData(r.value); setError('') } else setError(r.error)
  }, [query])
  useEffect(() => { if (visible) void load() }, [visible, load])
  // Which check this screen shows: the day, or the last 7 or 30 days up to today.
  const checkKey = week ? `${period}:${today}` : day
  const range = useMemo(() => (week ? { from: dayStart(shiftDay(today, -(span - 1))), to: startOfDay(dayStart(today), 1) } : { from: dayStart(day), to: startOfDay(dayStart(day), 1) }), [week, span, today, day])
  const loadEstimate = useCallback(async () => {
    const r = await window.jsd.analytics.estimateDay(range)
    if (r.ok) setEstimate(r.value)
  }, [range])
  useEffect(() => { if (visible) void loadEstimate() }, [visible, loadEstimate])
  useEffect(() => (visible ? window.jsd.on('analytics', () => { void load(); void loadEstimate() }) : undefined), [visible, load, loadEstimate])
  // Only when the person clicks Check: every post and comment published that
  // day or in the last 7 days (whatever the other filters), read again even if
  // read recently; a platform's Check: only that platform.
  const runCheck = useCallback(async (platform?: Platform) => {
    const r = await window.jsd.analytics.checkDay({ day: checkKey, ...range, force: true, platforms: platform ? [platform] : undefined })
    if (r.ok) setCheck(r.value); else setError(r.error)
  }, [checkKey, range])
  // A check of this period may still be running (started before switching away).
  useEffect(() => {
    setCheck(null)
    if (visible) window.jsd.analytics.checkState().then((state) => { if (state && state.day === checkKey) setCheck(state) }).catch(() => {})
  }, [visible, checkKey])
  useEffect(() => (visible ? window.jsd.on('analyticsCheck', (state) => { if (state && state.day === checkKey) { setCheck({ ...state }); if (!state.running) void loadEstimate() } }) : undefined), [visible, checkKey, loadEstimate])

  useEffect(() => { setPage(1) }, [query, pageSize])
  const pages = Math.max(1, Math.ceil((data?.items.length || 0) / pageSize))
  const shownPage = Math.min(page, pages)
  const pageItems = (data?.items || []).slice((shownPage - 1) * pageSize, shownPage * pageSize)
  const togglePlatform = (p: Platform): void => setPlatforms((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]))


  return (
    <div>
      <PageHeader title="Analytics" subtitle="Engagement on the posts and comments you published on one day or in the last 7 or 30 days, read from your connected accounts on this computer. N/A means the platform does not show that number." />

      <Card className="mb-5">
        <div className="flex flex-wrap items-end gap-3">
          <div><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Published</span>
            <Segmented value={period} onChange={setPeriod} options={[{ value: 'day', label: 'One day' }, { value: 'week', label: 'Last 7 days' }, { value: 'month', label: 'Last 30 days' }]} />
          </div>
          {!week && <div><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Published on</span>
            <div className="flex items-center gap-1">
              <Button variant="secondary" icon={<ChevronLeft className="size-4" />} onClick={() => setDay(shiftDay(day, -1))} title="The day before" aria-label="The day before" data-analytics-prev />
              <Input type="date" value={day} max={today} onChange={(e) => { if (e.target.value) setDay(e.target.value > today ? today : e.target.value) }} className="w-40" data-analytics-day />
              <Button variant="secondary" icon={<ChevronRight className="size-4" />} disabled={day >= today} onClick={() => setDay(shiftDay(day, 1))} title="The day after" aria-label="The day after" data-analytics-next />
              {day !== today && <Button variant="ghost" onClick={() => setDay(today)} data-analytics-today>Today</Button>}
            </div>
          </div>}
          <div><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Show</span>
            <Segmented value={kinds} onChange={setKinds} options={[{ value: 'all', label: 'Posts and comments' }, { value: 'post', label: 'Posts' }, { value: 'comment', label: 'Comments' }]} />
          </div>
          <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Project</span>
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-48" data-analytics-project>
              <option value="">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </label>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {PLATFORMS.map((p) => (
            <button key={p} onClick={() => togglePlatform(p)} data-analytics-platform={p}
              className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition', platforms.includes(p) ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-400')}>
              <PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}
            </button>
          ))}
          <span className="text-[12px] text-zinc-400">{platforms.length ? '' : 'All platforms'}</span>
        </div>
      </Card>

      <CheckStatus check={check} estimate={estimate} checkKey={checkKey} when={when} onCheck={(p) => { void runCheck(p) }} />
      {error && <div className="mb-4"><Notice tone="bad">{error}</Notice></div>}
      {data && (
        <>
          <div className="mb-5 grid grid-cols-2 gap-3 md:grid-cols-5" data-analytics-tiles>
            <Tile label="Tracked" value={data.totals.tracked} sub={`${data.totals.items} published${data.untrackable ? ` · ${data.untrackable} untrackable` : ''}`} hint={`Posts and comments published ${week ? `in these ${span} days` : 'on this day'} whose numbers have been read at least once`} />
            {METRICS.map((k) => <Tile key={k} label={COLUMN[k].label} value={fmt(data.totals[k])} sub={change(data.totals[k], data.previous[k], than)} hint={COLUMN[k].hint} />)}
          </div>

          <div className="mb-5 grid gap-5 lg:grid-cols-2">
            <Breakdown title="By platform" groups={data.byPlatform} mark />
            <Breakdown title="By project" groups={data.byProject} />
          </div>
          <div className="mb-5"><Breakdown title="Posts vs comments" groups={data.byKind} /></div>

          <Card className="mb-5 p-0">
            <div className="flex items-baseline justify-between px-5 pb-2 pt-4">
              <h2 className="text-[14px] font-semibold">Posts and comments</h2>
              <span className="text-[12px] text-zinc-500">{data.items.length ? 'Most engaged first · click one for its trend' : ''}</span>
            </div>
            {data.items.length ? (
              <table className="w-full table-fixed text-[12.5px]" data-analytics-items>
                <colgroup><col />{METRICS.map((k) => <col key={k} className="w-[76px]" />)}<col className="w-[104px]" /></colgroup>
                <thead>
                  <tr className="border-y border-zinc-100 text-left text-[11.5px] text-zinc-500 dark:border-zinc-800">
                    <th className="px-5 py-2 font-medium">Item</th>
                    {METRICS.map((k) => <th key={k} className="px-2 py-2 text-right font-medium" title={COLUMN[k].hint}>{COLUMN[k].label}</th>)}
                    <th className="px-5 py-2 text-right font-medium">Checked</th>
                  </tr>
                </thead>
                <tbody>
                  {pageItems.map((i) => (
                    <ItemRows key={i.id} item={i} open={open === i.id} onToggle={() => setOpen(open === i.id ? null : i.id)} />
                  ))}
                </tbody>
              </table>
            ) : null}
            {data.items.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 text-[12.5px] text-zinc-500" data-analytics-pagination>
                <span data-analytics-page-info>{(shownPage - 1) * pageSize + 1}–{Math.min(shownPage * pageSize, data.items.length)} of {data.items.length}</span>
                <div className="flex items-center gap-2">
                  <Select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="w-28" data-analytics-page-size>
                    {[10, 20, 50].map((n) => <option key={n} value={n}>{n} per page</option>)}
                  </Select>
                  <Button variant="secondary" icon={<ChevronLeft className="size-4" />} disabled={shownPage <= 1} onClick={() => { setPage(shownPage - 1); setOpen(null) }} data-analytics-prev-page>Previous</Button>
                  <Badge tone="neutral" icon={false}>Page {shownPage} of {pages}</Badge>
                  <Button variant="secondary" disabled={shownPage >= pages} onClick={() => { setPage(shownPage + 1); setOpen(null) }} data-analytics-next-page>Next <ChevronRight className="size-4" /></Button>
                </div>
              </div>
            )}
            {data.items.length ? null : <div className="px-5 pb-6 pt-2 text-[12.5px] text-zinc-500">Nothing published {when}. Comments you post from Discovery and posts you publish from Compose appear here, on the day they were published.</div>}
          </Card>

        </>
      )}
    </div>
  )
}

// Progress of the day's check, per platform.
const CHECK_TEXT: Record<AnalyticsCheckState['platforms']['x']['status'], (p: AnalyticsCheckState['platforms']['x']) => string> = {
  waiting: (p) => `${p.total} waiting`,
  running: (p) => `${p.done} of ${p.total}`,
  done: (p) => `${p.done} checked`,
  not_connected: () => 'not connected (Accounts)',
  limit: (p) => `${p.done} checked, ${p.left} not checked: today's limit reached`,
  busy: () => 'busy with another check; try again',
  nothing: () => '',
}
// Shown as posts (each counts one post page or Reddit request).
const unit = (_p: Platform, n: number): string => (n === 1 ? 'post' : 'posts')
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

// The day's Check, per platform: before it, what it needs and what is left
// today; during and after it, its progress and what is left.
function CheckStatus({ check, estimate, checkKey, when, onCheck }: { check: AnalyticsCheckState | null; estimate: AnalyticsDayEstimate | null; checkKey: string; when: string; onCheck(platform?: Platform): void }) {
  const ran = !!check && check.day === checkKey
  const only = ran && check.platform ? ` (${PLATFORM_LABEL[check.platform]} only)` : ''
  const title = !ran ? 'Not checked yet'
    : check.running ? 'Checking'
      : PLATFORMS.every((p) => check.platforms[p].status === 'nothing') ? 'Nothing to check'
        : PLATFORMS.some((p) => check.platforms[p].done > 0) ? 'Checked' : 'Not checked'
  return (
    <div className="mb-5 rounded-xl border border-zinc-200 bg-white px-4 py-3 text-[12.5px] shadow-sm dark:border-zinc-800 dark:bg-zinc-900" data-analytics-check data-state={!ran ? 'idle' : check.running ? 'running' : 'finished'}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="inline-flex items-center gap-1.5 font-medium">
          {ran && check.running ? <LoaderCircle className="size-4 animate-spin text-indigo-500" /> : <RefreshCw className="size-4 text-zinc-400" />}{title}
        </span>
        <span className="text-zinc-500">{ran ? `Posts and comments published ${when}${only}.` : <>Showing the numbers last read. <b className="font-medium text-zinc-700 dark:text-zinc-300">Check all</b> reads all the posts and comments published {when}; <b className="font-medium text-zinc-700 dark:text-zinc-300">Check</b> on a platform reads only that platform.</>}</span>
        <Button variant={ran ? 'secondary' : 'primary'} className="ml-auto" disabled={ran && check.running} onClick={() => onCheck()} icon={<RefreshCw className="size-4" />} data-analytics-check-run>{ran && !check.platform ? 'Check all again' : 'Check all'}</Button>
      </div>
      <div className="mt-2.5 grid gap-1.5" data-analytics-budget>
        {PLATFORMS.map((p) => {
          const e = estimate?.platforms[p]
          const left = e ? Math.max(0, e.limit - e.used) : null
          const s = ran ? check.platforms[p] : null
          const short = !ran && e && e.items > 0 && e.cost > (left ?? 0)
          const spent = e && left === 0
          const what = s
            ? (s.status === 'nothing' ? (check?.platform && check.platform !== p ? '' : `nothing published ${when}`) : CHECK_TEXT[s.status](s))
            : e ? (e.items ? `${plural(e.items, 'post or comment', 'posts and comments')} to check` : `nothing published ${when}`) : ''
          return (
            <div key={p} className="flex flex-wrap items-center gap-x-2 gap-y-0.5" data-analytics-check-platform={p} data-status={s ? s.status : 'idle'}>
              <PlatformMark platform={p} size="sm" />
              <span className="w-16 font-medium text-zinc-700 dark:text-zinc-300">{PLATFORM_LABEL[p]}</span>
              <span className="text-zinc-600 dark:text-zinc-400">{what}</span>
              {e && (
                <span className={cx('ml-auto tabular-nums', spent || short ? 'text-amber-600 dark:text-amber-400' : 'text-zinc-500')} data-analytics-left={p}>
                  {spent ? `today's limit used (${e.limit} ${unit(p, e.limit)}) · resets at midnight`
                    : `${left} of ${e.limit} ${unit(p, e.limit)} left today${short ? ` · ${e.cost - (left ?? 0)} will wait until tomorrow` : ''}`}
                </span>
              )}
              <Button variant="secondary" className={cx('h-7 px-2.5 text-[12px]', !e && 'ml-auto')} disabled={(ran && check.running) || !e?.items} onClick={() => onCheck(p)}
                title={e?.items ? `Check only the ${PLATFORM_LABEL[p]} posts and comments published ${when}` : `Nothing published ${when} on ${PLATFORM_LABEL[p]}`} icon={<RefreshCw className="size-3.5" />} data-analytics-check-one={p}>Check</Button>
            </div>
          )
        })}
      </div>
    </div>
  )
}

function Breakdown({ title, groups, mark }: { title: string; groups: AnalyticsGroup[]; mark?: boolean }) {
  const max = Math.max(1, ...groups.map((g) => engagement(g.totals)))
  return (
    <Card>
      <h2 className="mb-3 text-[14px] font-semibold">{title}</h2>
      {groups.length ? (
        // Fixed layout: the four numbers keep their width; a long name is cut off (full name on hover).
        <table className="w-full table-fixed text-[12.5px]" data-analytics-breakdown={title}>
          <colgroup><col />{METRICS.map((k) => <col key={k} className="w-16" />)}</colgroup>
          <thead><tr className="text-left text-[11.5px] text-zinc-500"><th className="pb-1.5 font-medium" />{METRICS.map((k) => <th key={k} className="pb-1.5 pl-2 text-right font-medium" title={COLUMN[k].hint}>{COLUMN[k].label}</th>)}</tr></thead>
          <tbody>
            {groups.map((g) => (
              <tr key={g.key} className="align-top">
                <td className="min-w-0 py-1.5 pr-3">
                  <div className="flex min-w-0 items-center gap-1.5" title={g.label}>{mark && <PlatformMark platform={g.key as Platform} size="sm" />}<span className="min-w-0 truncate">{g.label}</span><span className="shrink-0 text-zinc-400">{g.totals.items}</span></div>
                  <div className="mt-1.5 w-full max-w-40"><StackBar m={g.totals} max={max} /></div>
                </td>
                {METRICS.map((k) => <td key={k} className={cx('py-1.5 pl-2 text-right tabular-nums', g.totals[k] === null && 'text-zinc-400')}>{fmt(g.totals[k])}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      ) : <div className="text-[12.5px] text-zinc-500">Nothing yet.</div>}
    </Card>
  )
}

function ItemRows({ item, open, onToggle }: { item: EngagementItem; open: boolean; onToggle(): void }) {
  const state = STATE[item.state]
  return (
    <>
      <tr className={cx('cursor-pointer border-b border-zinc-100 align-top hover:bg-zinc-50 dark:border-zinc-800 dark:hover:bg-zinc-800/40', open && 'bg-zinc-50 dark:bg-zinc-800/40')} onClick={onToggle} data-analytics-item={item.id}>
        <td className="max-w-0 px-5 py-2.5">
          <div className="flex items-center gap-2">
            <PlatformMark platform={item.platform} size="sm" />
            <Badge tone="neutral" icon={false}>{item.kind === 'post' ? 'Post' : 'Comment'}</Badge>
            {item.state !== 'active' && <Badge tone={state.tone} icon={false}>{state.text}</Badge>}
            {item.state === 'active' && item.needsLink && <Badge tone="neutral" icon={false}>Looking for it on the next Check</Badge>}
            <span className="truncate text-zinc-500">{item.projectName} · {new Date(item.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}{item.userName ? ` · ${item.userName}` : ''}</span>
          </div>
          <div className="mt-1 line-clamp-2 text-zinc-800 dark:text-zinc-200">{item.text}</div>
        </td>
        {METRICS.map((k) => <td key={k} className={cx('px-2 py-2.5 text-right tabular-nums', item[k] === null && 'text-zinc-400')}>{item.metricsAt === null && item[k] === null && item.state === 'active' ? '…' : fmt(item[k])}</td>)}
        <td className="whitespace-nowrap px-5 py-2.5 text-right text-zinc-500">{item.metricsAt ? timeAgo(item.metricsAt) : item.state === 'active' ? 'not yet' : '—'}</td>
      </tr>
      {open && <tr className="border-b border-zinc-100 dark:border-zinc-800"><td colSpan={6} className="px-5 pb-4 pt-1"><ItemDetail item={item} /></td></tr>}
    </>
  )
}

function ItemDetail({ item }: { item: EngagementItem }) {
  const [detail, setDetail] = useState<AnalyticsItemDetail | null>(null)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const load = useCallback(() => { window.jsd.analytics.item(item.id).then((r) => { if (r.ok) setDetail(r.value) }) }, [item.id])
  useEffect(() => { load() }, [load, item.metricsAt])
  const refresh = async (): Promise<void> => {
    setBusy(true); setMessage(null)
    const r = await window.jsd.analytics.refresh(item.id)
    setBusy(false)
    setMessage(r.ok ? { tone: 'ok', text: 'Checked just now.' } : { tone: 'bad', text: r.error })
    load()
  }
  const snaps = detail?.snapshots || []
  const engagementSeries = ENGAGEMENT.filter((s) => snaps.some((p) => p[s.key] !== null))
  const extra = Object.entries(item.extra).filter(([k, v]) => k !== 'reactionTypes' && v !== null && typeof v === 'number')
  const reactions = item.extra.reactionTypes && typeof item.extra.reactionTypes === 'object' ? Object.entries(item.extra.reactionTypes as Record<string, number>).filter(([, n]) => n > 0) : []
  return (
    <div className="grid gap-3" data-analytics-detail>
      <div className="flex flex-wrap items-center gap-2 text-[12px]">
        {item.url && <Button variant="secondary" icon={<ExternalLink className="size-4" />} onClick={() => window.jsd.system.openExternal(item.url)}>Open</Button>}
        {item.state === 'active' && !item.needsLink && <Button variant="secondary" icon={<RefreshCw className="size-4" />} busy={busy} onClick={refresh} data-analytics-refresh>Refresh now</Button>}
        <span className="text-zinc-500">
          {item.state === 'active' ? `${item.checks} ${item.checks === 1 ? 'check' : 'checks'}` : item.note || STATE[item.state].text}
        </span>
        {message && <span className={message.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>{message.text}</span>}
        {item.state === 'active' && item.note && <span className="text-amber-600 dark:text-amber-400">Last check: {item.note}</span>}
      </div>
      {item.undoable && <NotPosted item={item} />}
      {item.needsLink && item.postId && <AddPostLink postId={item.postId} platform={item.platform} onAdded={load} />}
      {(extra.length > 0 || reactions.length > 0) && (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-zinc-600 dark:text-zinc-400">
          {extra.map(([k, v]) => <span key={k}><b className="tabular-nums text-zinc-900 dark:text-zinc-100">{(v as number).toLocaleString('en-US')}</b> {EXTRA_LABEL[k] || k}</span>)}
          {reactions.length > 0 && <span>Reactions: {reactions.map(([t, n]) => `${n} ${t.toLowerCase().replace(/_/g, ' ')}`).join(', ')}</span>}
        </div>
      )}
      {snaps.length > 0 && (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <div className="mb-1 flex items-baseline justify-between"><span className="text-[12px] font-medium">Engagement over time</span><Legend series={engagementSeries} /></div>
            <TrendLines points={snaps} series={engagementSeries} label="Engagement over time" />
          </div>
          {snaps.some((p) => p.views !== null) && (
            <div>
              <div className="mb-1 text-[12px] font-medium">Views over time</div>
              <TrendLines points={snaps} series={[SERIES.views]} label="Views over time" />
            </div>
          )}
        </div>
      )}
      {snaps.length > 0 && (
        <details className="text-[12px]">
          <summary className="cursor-pointer text-zinc-500">All readings ({snaps.length})</summary>
          <table className="mt-2 w-full max-w-xl tabular-nums" data-analytics-readings>
            <thead><tr className="text-left text-zinc-500"><th className="py-1 font-medium">Checked</th>{METRICS.map((k) => <th key={k} className="py-1 text-right font-medium">{COLUMN[k].label}</th>)}<th className="py-1 pl-3 text-right font-medium">Trend</th></tr></thead>
            <tbody>
              {[...snaps].reverse().map((s, i) => (
                <tr key={s.at}><td className="py-0.5">{new Date(s.at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</td>
                  {METRICS.map((k) => <td key={k} className={cx('py-0.5 text-right', s[k] === null && 'text-zinc-400')}>{fmt(s[k])}</td>)}
                  <td className="py-0.5 pl-3 text-right">{i === 0 && <Sparkline values={snaps.map(engagement)} />}</td></tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
      {!snaps.length && item.state === 'active' && <div className="text-[12px] text-zinc-500">Not read yet. The first check is about an hour after publishing.</div>}
    </div>
  )
}
const EXTRA_LABEL: Record<string, string> = {
  quotes: 'quotes', bookmarks: 'bookmarks', upvoteRatio: 'upvote ratio', membersReached: 'members reached', saves: 'saves', sends: 'sends',
  profileViewers: 'profile viewers from this post', followersGained: 'followers gained',
}


// A post published by hand (Copy & open) with no link: Check looks for it
// among your latest posts; or give its link here and it is tracked from the next Check.
function AddPostLink({ postId, platform, onAdded }: { postId: string; platform: EngagementItem['platform']; onAdded(): void }) {
  const [link, setLink] = useState('')
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  return (
    <form className="flex flex-wrap items-center gap-2 text-[12px]" data-analytics-add-link onSubmit={async (e) => {
      e.preventDefault(); setMessage(null)
      const r = await window.jsd.compose.addLink(postId, link)
      if (r.ok) { setLink(''); setMessage({ tone: 'ok', text: 'Link saved: it is read on the next Check.' }); onAdded() } else setMessage({ tone: 'bad', text: r.error })
    }}>
      <span className="text-zinc-500">No link yet. Check looks for it among your latest posts, or paste it:</span>
      <Input value={link} onChange={(e) => setLink(e.target.value)} placeholder={platform === 'linkedin' ? '··· → Copy link to post' : 'Share → Copy link'} className="min-w-[240px] flex-1" data-analytics-link-input />
      <Button variant="secondary" type="submit" disabled={!link.trim()} data-analytics-link-save>Add link</Button>
      {message && <span className={message.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>{message.text}</span>}
    </form>
  )
}

// Marked posted by hand and not found on the platform (yet): maybe it was
// never posted. "Not posted after all" takes the mark back.
function NotPosted({ item }: { item: EngagementItem }) {
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const label = PLATFORM_LABEL[item.platform]
  const what = item.kind === 'post' ? 'post' : 'reply'
  return (
    <div className="flex flex-wrap items-center gap-2 text-[12px]" data-analytics-not-posted>
      <span className={item.state === 'untrackable' ? 'text-amber-700 dark:text-amber-400' : 'text-zinc-500'}>
        {item.state === 'untrackable' ? `Not found on ${label}. Did you post this ${what}?` : `You marked this ${what} as posted yourself. If you did not post it after all:`}
      </span>
      <Button variant="secondary" onClick={async () => {
        if (!await window.jsd.system.confirm('Not posted after all?', `The ${what} is taken back: it no longer counts in Reports and Analytics.`)) return
        const r = await window.jsd.analytics.unmark(item.id)
        setMessage(r.ok ? { tone: 'ok', text: 'Taken back.' } : { tone: 'bad', text: r.error })
      }} data-analytics-unmark>Not posted after all</Button>
      {message && <span className={message.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}>{message.text}</span>}
    </div>
  )
}
