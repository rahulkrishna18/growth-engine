// Reports: everything posted, edited or deleted in a date range, by when it
// happened; counts by platform, project, person and day; CSV and PDF files.
import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, FileSpreadsheet, FileText, FolderOpen } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type Platform, type PublicUser, type Report, type ReportFormat, type ReportQuery, type ReportRow } from '@shared/types'
import { plural, problemsText, rangeText, startOfDay } from '@shared/report-labels'
import { ActionRow, GroupTable, Tile } from '../components/ReportParts'
import { Button, Card, Input, Notice, PageHeader, PlatformMark, Segmented, Select, cx } from '../components/ui'
import { useStore } from '../lib/store'
import { fileManager } from '../lib/platform'

type Preset = 'today' | 'yesterday' | '7d' | '30d' | 'month' | 'last_month' | 'custom'
type Kind = 'all' | 'comments' | 'posts' | 'changes' | 'problems'
const PAGE = 20 // actions per page (Rahul 23 Nov: 20)

const pad = (n: number): string => String(n).padStart(2, '0')
const toInput = (ms: number): string => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }
const fromInput = (v: string): number => { const [y, m, d] = v.split('-').map(Number); return new Date(y, m - 1, d).getTime() }
// [first day, last day] of a preset, as dates for the inputs.
function presetDays(p: Exclude<Preset, 'custom'>, now = Date.now()): [string, string] {
  const today = startOfDay(now)
  const d = new Date(today)
  switch (p) {
    case 'today': return [toInput(today), toInput(today)]
    case 'yesterday': return [toInput(startOfDay(now, -1)), toInput(startOfDay(now, -1))]
    case '7d': return [toInput(startOfDay(now, -6)), toInput(today)]
    case '30d': return [toInput(startOfDay(now, -29)), toInput(today)]
    case 'month': return [toInput(new Date(d.getFullYear(), d.getMonth(), 1).getTime()), toInput(today)]
    case 'last_month': return [toInput(new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime()), toInput(new Date(d.getFullYear(), d.getMonth(), 0).getTime())]
  }
}
const KIND_TEST: Record<Kind, (r: ReportRow) => boolean> = {
  all: () => true,
  comments: (r) => r.action === 'comment',
  posts: (r) => r.action === 'post',
  changes: (r) => r.action === 'post_edited' || r.action === 'post_deleted',
  problems: (r) => !r.ok,
}

export function Reports({ visible }: { visible: boolean }) {
  const { projects, auth } = useStore()
  const isAdmin = auth?.user?.role === 'admin'
  const [preset, setPreset] = useState<Preset>('7d')
  const [[first, last], setDays] = useState<[string, string]>(() => presetDays('7d'))
  const [projectId, setProjectId] = useState('')
  const [platforms, setPlatforms] = useState<Platform[]>([])
  const [userId, setUserId] = useState('')
  const [people, setPeople] = useState<PublicUser[]>([])
  const [report, setReport] = useState<Report | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState<'' | 'load' | ReportFormat>('')
  const [saved, setSaved] = useState<{ path: string; actions: number } | null>(null)
  const [kind, setKind] = useState<Kind>('all')
  const [page, setPage] = useState(1)

  useEffect(() => { if (isAdmin && visible) window.jsd.users.list().then(setPeople).catch(() => setPeople([])) }, [isAdmin, visible])
  const choosePreset = (p: Preset): void => { setPreset(p); if (p !== 'custom') setDays(presetDays(p)) }

  const query = useMemo((): ReportQuery | null => {
    if (!first || !last) return null
    const from = fromInput(first)
    const to = startOfDay(fromInput(last), 1)
    return { from, to, ...(projectId ? { projectId } : {}), ...(platforms.length ? { platforms } : {}), ...(isAdmin && userId ? { userId } : {}) }
  }, [first, last, projectId, platforms, userId, isAdmin])

  const load = useCallback(async () => {
    if (!query) return
    if (query.from >= query.to) { setError('The first day must be on or before the last day.'); setReport(null); return }
    setBusy('load')
    const r = await window.jsd.reports.get(query)
    setBusy('')
    if (r.ok) { setReport(r.value); setError('') } else { setError(r.error); setReport(null) }
  }, [query])
  useEffect(() => { if (visible) load() }, [visible, load])
  useEffect(() => { setPage(1) }, [report, kind])

  const save = async (format: ReportFormat) => {
    if (!query) return
    setBusy(format); setSaved(null); setError('')
    const r = await window.jsd.reports.export(query, format)
    setBusy('')
    if (r.ok) setSaved(r.value)
    else if (r.code !== 'CANCELLED') setError(r.error)
  }
  const togglePlatform = (p: Platform): void => setPlatforms((list) => (list.includes(p) ? list.filter((x) => x !== p) : [...list, p]))

  const rows = report ? report.rows.filter(KIND_TEST[kind]) : []
  const pages = Math.max(1, Math.ceil(rows.length / PAGE))
  const t = report?.totals
  const kindCount = (k: Kind): number => (report ? report.rows.filter(KIND_TEST[k]).length : 0)

  return (
    <div>
      <PageHeader title="Reports" subtitle="What was posted, edited and deleted, by the day it happened. Save it as a CSV for spreadsheets or a PDF to share."
        actions={
          <div className="flex gap-2">
            <Button variant="secondary" icon={<FileSpreadsheet className="size-4" />} busy={busy === 'csv'} disabled={!report || !!busy} onClick={() => save('csv')} data-export="csv">CSV</Button>
            <Button icon={<FileText className="size-4" />} busy={busy === 'pdf'} disabled={!report || !!busy} onClick={() => save('pdf')} data-export="pdf">PDF</Button>
          </div>
        } />

      <Card className="mb-5" data-report-filters>
        <div className="flex flex-wrap items-end gap-3">
          <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Period</span>
            <Select value={preset} onChange={(e) => choosePreset(e.target.value as Preset)} className="w-40" data-report-preset>
              <option value="today">Today</option><option value="yesterday">Yesterday</option><option value="7d">Last 7 days</option><option value="30d">Last 30 days</option>
              <option value="month">This month</option><option value="last_month">Last month</option><option value="custom">Choose dates</option>
            </Select>
          </label>
          <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">From</span>
            <Input type="date" value={first} max={last} onChange={(e) => { setPreset('custom'); setDays([e.target.value, last]) }} className="w-40" data-report-from />
          </label>
          <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">To (included)</span>
            <Input type="date" value={last} min={first} onChange={(e) => { setPreset('custom'); setDays([first, e.target.value]) }} className="w-40" data-report-to />
          </label>
          <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Project</span>
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-52" data-report-project>
              <option value="">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
          </label>
          {isAdmin && (
            <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Person</span>
              <Select value={userId} onChange={(e) => setUserId(e.target.value)} className="w-44" data-report-person>
                <option value="">Everyone</option>
                {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </Select>
            </label>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {PLATFORMS.map((p) => (
            <button key={p} onClick={() => togglePlatform(p)} data-report-platform={p}
              className={cx('inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] transition', platforms.includes(p) ? 'border-indigo-500 bg-indigo-50 text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300' : 'border-zinc-200 text-zinc-600 hover:border-zinc-300 dark:border-zinc-700 dark:text-zinc-400')}>
              <PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}
            </button>
          ))}
          <span className="text-[12px] text-zinc-400">{platforms.length ? '' : 'All platforms'}</span>
          {report && <span className="ml-auto text-[12px] text-zinc-500" data-report-scope>{rangeText(report.query.from, report.query.to)} · {report.scope}</span>}
        </div>
      </Card>

      {error && <div className="mb-4" data-report-error><Notice tone="bad">{error}</Notice></div>}
      {saved && (
        <div className="mb-4" data-report-saved>
          <Notice tone="ok" actions={<Button variant="secondary" icon={<FolderOpen className="size-4" />} onClick={() => window.jsd.system.showFile(saved.path)}>Show in {fileManager}</Button>}>
            Saved {saved.actions} actions to {saved.path.split('/').pop()}
          </Notice>
        </div>
      )}

      {report && t && (
        <div className="grid grid-cols-1 gap-5" data-report>
          {problemsText(t) && <Notice tone="warn">{problemsText(t)[0].toUpperCase() + problemsText(t).slice(1)}. They are under “Problems” below.</Notice>}
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-report-tiles>
            <Tile label="Comments posted" value={t.comments} sub={t.commentsFailed ? `${t.commentsFailed} failed` : 'none failed'} />
            <Tile label="Posts published" value={t.posts} sub={`${t.edits} edited · ${t.deletes} deleted`} />
            <Tile label="Posts found" value={t.found} sub={plural(t.aiRequests, 'AI request')} />
            <Tile label="From an AI draft" value={t.fromAi} sub={`${t.aiEdited} edited before posting`} />
          </div>

          <Card>
            <h2 className="mb-2 text-[14px] font-semibold">By platform</h2>
            <GroupTable testId="platform" groups={report.byPlatform} columns={['comments', 'posts', 'edits', 'deletes', 'commentsFailed', 'postsFailed', 'fromAi', 'found']} />
          </Card>
          <div className={cx('grid grid-cols-1 gap-5', isAdmin && report.byUser.length > 1 && 'xl:grid-cols-2')}>
            <Card>
              <h2 className="mb-2 text-[14px] font-semibold">By project</h2>
              {report.byProject.length ? <GroupTable testId="project" groups={report.byProject} columns={['comments', 'posts', 'fromAi', 'found']} /> : <p className="text-[12.5px] text-zinc-500">Nothing in this range.</p>}
            </Card>
            {isAdmin && report.byUser.length > 1 && (
              <Card><h2 className="mb-2 text-[14px] font-semibold">By person</h2><GroupTable testId="person" groups={report.byUser} columns={['comments', 'posts', 'fromAi', 'aiRequests']} /></Card>
            )}
          </div>
          {report.byDay.length > 1 && (
            <Card>
              <h2 className="mb-2 text-[14px] font-semibold">By day</h2>
              <GroupTable testId="day" groups={report.byDay} columns={['comments', 'posts', 'edits', 'deletes', 'found', 'aiRequests']} />
            </Card>
          )}

          <Card>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-[14px] font-semibold">Actions</h2>
              <Segmented value={kind} onChange={setKind} options={[
                { value: 'all', label: <>All <span className="text-zinc-400">{kindCount('all')}</span></> },
                { value: 'comments', label: <>Comments <span className="text-zinc-400">{kindCount('comments')}</span></> },
                { value: 'posts', label: <>Posts <span className="text-zinc-400">{kindCount('posts')}</span></> },
                { value: 'changes', label: <>Edits, deletions <span className="text-zinc-400">{kindCount('changes')}</span></> },
                { value: 'problems', label: <>Problems <span className="text-zinc-400">{kindCount('problems')}</span></> },
              ]} />
            </div>
            {report.truncated && <p className="mb-2 text-[12px] text-amber-600">Only the latest {report.rows.length} actions are listed here; the counts and the CSV include all of them.</p>}
            {rows.length
              ? <div data-report-rows>{rows.slice((page - 1) * PAGE, page * PAGE).map((r) => <ActionRow key={r.id} row={r} showPerson={isAdmin} />)}</div>
              : <p className="py-6 text-center text-[12.5px] text-zinc-500" data-report-empty>Nothing {kind === 'problems' ? 'went wrong' : 'here'} in this range.</p>}
            {pages > 1 && (
              <div className="mt-3 flex items-center justify-end gap-2 text-[12.5px] text-zinc-500">
                {(page - 1) * PAGE + 1}–{Math.min(rows.length, page * PAGE)} of {rows.length}
                <Button variant="ghost" disabled={page <= 1} onClick={() => setPage(page - 1)} icon={<ChevronLeft className="size-4" />} />
                <Button variant="ghost" disabled={page >= pages} onClick={() => setPage(page + 1)} icon={<ChevronRight className="size-4" />} />
              </div>
            )}
          </Card>
        </div>
      )}
    </div>
  )
}
