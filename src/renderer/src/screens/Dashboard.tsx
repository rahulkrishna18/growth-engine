// The last 30 days at a glance: what was posted, found and drafted, per day,
// platform and project, and what is waiting in the inbox.
import { useCallback, useEffect, useState } from 'react'
import { BarChart3, Inbox as InboxIcon, RefreshCw, Sparkles } from 'lucide-react'
import type { DashboardData } from '@shared/types'
import { plural, problemsText } from '@shared/report-labels'
import { ActionRow, ChartKey, DayChart, GroupBars, Tile, Trend } from '../components/ReportParts'
import { Button, Card, EmptyState, Notice, PageHeader, Segmented, Select } from '../components/ui'
import { useStore } from '../lib/store'
import { thisComputer } from '../lib/platform'

export function Dashboard({ visible, onOpen }: { visible: boolean; onOpen(screen: 'inbox' | 'reports' | 'projects'): void }) {
  const { projects, jobs, auth } = useStore()
  const isAdmin = auth?.user?.role === 'admin'
  const [projectId, setProjectId] = useState('')
  const [period, setPeriod] = useState<'7' | '30'>('7')
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setBusy(true)
    const r = await window.jsd.reports.dashboard(projectId || null)
    setBusy(false)
    if (r.ok) { setData(r.value); setError('') } else setError(r.error)
  }, [projectId])
  // Fresh numbers whenever it is opened, and when a job finishes while it is open.
  const finished = jobs.filter((j) => j.status === 'succeeded' || j.status === 'failed').length
  useEffect(() => { if (visible) load() }, [visible, load, finished])
  useEffect(() => { if (projectId && !projects.some((p) => p.id === projectId)) setProjectId('') }, [projects, projectId])

  const c = data ? (period === '7' ? data.last7 : data.last30) : null
  const handWritten = c ? Math.max(0, c.comments + c.posts - c.fromAi) : 0
  return (
    <div>
      <PageHeader title="Dashboard" subtitle={isAdmin ? `The last 30 days, for everyone using the app on ${thisComputer}.` : 'Your last 30 days.'}
        actions={
          <div className="flex items-center gap-2">
            <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-52" data-dashboard-project>
              <option value="">All projects</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </Select>
            <Button variant="secondary" icon={<RefreshCw className="size-4" />} busy={busy} onClick={load} title="Refresh" />
          </div>
        } />
      {error && <div className="mb-4"><Notice tone="bad">{error}</Notice></div>}
      {data && c && (
        <div className="grid grid-cols-1 gap-5" data-dashboard>
          <div className="flex items-center justify-between gap-3">
            <Segmented value={period} onChange={setPeriod} options={[{ value: '7', label: 'Last 7 days' }, { value: '30', label: 'Last 30 days' }]} />
            <button className="text-[12.5px] text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => onOpen('reports')}>Full report →</button>
          </div>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4" data-dashboard-tiles>
            <Tile label="Comments posted" value={c.comments} sub={period === '7' ? <Trend now={data.last7.comments} before={data.previous7.comments} /> : c.commentsFailed ? `${c.commentsFailed} failed` : 'none failed'} />
            <Tile label="Posts published" value={c.posts} sub={period === '7' ? <Trend now={data.last7.posts} before={data.previous7.posts} /> : `${c.edits} edited · ${c.deletes} deleted`} />
            <Tile label="Posts found" value={c.found} sub={`${plural(data.waiting.newPosts, 'post')} waiting in the inbox`} />
            <Tile label="From an AI draft" value={c.fromAi} sub={`${c.aiEdited} edited before posting · ${plural(c.aiRequests, 'AI request')}`} hint="Comments and posts that started as an AI draft" />
          </div>
          {problemsText(c) && (
            <Notice tone="warn" actions={<Button variant="secondary" onClick={() => onOpen('reports')}>See them</Button>}>
              In the last {period} days: {problemsText(c)}.
            </Notice>
          )}

          <Card>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-[14px] font-semibold">Last 30 days</h2>
              <ChartKey />
            </div>
            <DayChart days={data.days} />
          </Card>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card><h2 className="mb-3 text-[14px] font-semibold">By platform · 30 days</h2><GroupBars groups={data.byPlatform} empty="Nothing yet." /></Card>
            <Card>
              <h2 className="mb-3 text-[14px] font-semibold">By project · 30 days</h2>
              <GroupBars groups={data.byProject} empty="Nothing yet." />
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <Card data-dashboard-ai>
              <h2 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><Sparkles className="size-4 text-indigo-500" />AI drafts · last {period} days</h2>
              <p className="mb-3 text-[12.5px] text-zinc-500">Of {c.comments + c.posts} comments and posts: how many started as an AI draft, and how many of those were changed before posting.</p>
              <div className="flex h-3 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
                {c.comments + c.posts > 0 && <>
                  <div className="bg-indigo-500" style={{ width: `${((c.fromAi - c.aiEdited) / (c.comments + c.posts)) * 100}%` }} title="AI draft, as written" />
                  <div className="bg-indigo-300 dark:bg-indigo-700" style={{ width: `${(c.aiEdited / (c.comments + c.posts)) * 100}%` }} title="AI draft, edited" />
                </>}
              </div>
              <div className="mt-2 flex flex-wrap gap-4 text-[12px] text-zinc-600 dark:text-zinc-400">
                <span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-indigo-500" />As written: <b className="tabular-nums">{c.fromAi - c.aiEdited}</b></span>
                <span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-indigo-300 dark:bg-indigo-700" />Edited: <b className="tabular-nums">{c.aiEdited}</b></span>
                <span><span className="mr-1.5 inline-block size-2.5 rounded-sm bg-zinc-200 dark:bg-zinc-700" />Written by hand: <b className="tabular-nums">{handWritten}</b></span>
              </div>
            </Card>
            <Card>
              <h2 className="mb-1 flex items-center gap-2 text-[14px] font-semibold"><InboxIcon className="size-4 text-zinc-500" />Waiting in the inbox</h2>
              <p className="text-[12.5px] text-zinc-500">{projectId ? 'This project' : 'Your projects'}: new posts nobody has replied to or dismissed yet.</p>
              <div className="mt-3 flex items-end gap-6">
                <div><div className="text-[24px] font-semibold tabular-nums" data-waiting>{data.waiting.newPosts}</div><div className="text-[12px] text-zinc-500">new posts</div></div>
                <div><div className="text-[24px] font-semibold tabular-nums">{data.waiting.withDraft}</div><div className="text-[12px] text-zinc-500">with an AI draft</div></div>
                <Button variant="secondary" className="ml-auto" onClick={() => onOpen('inbox')}>Open the inbox</Button>
              </div>
            </Card>
          </div>

          <Card>
            <h2 className="mb-1 text-[14px] font-semibold">Recent activity</h2>
            {data.recent.length
              ? <div data-recent>{data.recent.map((r) => <ActionRow key={r.id} row={r} showPerson={isAdmin} />)}</div>
              : <EmptyState icon={<BarChart3 className="size-6" />} title="Nothing posted in the last 30 days">
                  Replies from the inbox and posts from Compose show up here. {!projects.length && <button className="text-indigo-600 hover:underline" onClick={() => onOpen('projects')}>Create a project</button>}
                </EmptyState>}
          </Card>
        </div>
      )}
    </div>
  )
}
