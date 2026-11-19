import { useEffect, useState } from 'react'
import { Activity as ActivityIcon, ExternalLink } from 'lucide-react'
import type { ActivityEntry, Job } from '@shared/types'
import { RedditPostCard } from '../components/RedditPostCard'
import { Badge, Button, Card, EmptyState, PageHeader, PlatformMark, Segmented } from '../components/ui'
import { duration, timeAgo } from '../lib/format'
import { useStore } from '../lib/store'

const ACTION_LABEL: Record<string, string> = {
  app_setup: 'App set up', sign_up: 'Signed up', analytics_settings_changed: 'Changed analytics settings', sign_in: 'Signed in', sign_out: 'Signed out', password_changed: 'Changed password', password_reset: 'Password reset',
  user_created: 'Person added', user_updated: 'Person changed', project_created: 'Project created', project_updated: 'Project changed', project_ai_setup: 'Set up a project from a website',
  project_deleted: 'Project deleted', ai_settings_changed: 'Changed AI settings', report_exported: 'Saved a report', discovery_run: 'Found posts', web_find: 'Searched the web (AI)', social_sign_in_opened: 'Opened social sign-in', social_sign_out: 'Signed out of a social account', comment_marked_posted: 'Posted a reply by hand', post_marked_posted: 'Posted a post by hand', post_link_added: 'Added a post link', comment_unmarked: 'Took back a reply (not posted)', post_unmarked: 'Took back a post (not posted)', news_refreshed: 'Refreshed the news', style_learned: 'Learned writing style', style_samples_added: 'Added writing samples', style_deleted: 'Deleted writing style',
}

function JobBadge({ job }: { job: Job }) {
  switch (job.status) {
    case 'queued': return <Badge tone="neutral">Queued</Badge>
    case 'running': return <Badge tone="busy">Running</Badge>
    case 'succeeded': return <Badge tone="ok">Done</Badge>
    case 'cancelled': return <Badge tone="neutral" icon={false}>Cancelled</Badge>
    default: return <Badge tone="bad">Failed</Badge>
  }
}
const resultUrl = (job: Job): string => {
  const r = job.result as { url?: string } | undefined
  return job.status === 'succeeded' && r && typeof r.url === 'string' ? r.url : ''
}

export function Activity() {
  const { jobs, reddit } = useStore()
  const [tab, setTab] = useState<'jobs' | 'reddit' | 'history'>('jobs')
  const [history, setHistory] = useState<ActivityEntry[]>([])
  useEffect(() => { if (tab === 'history') window.jsd.activity.list().then(setHistory) }, [tab, jobs.length])
  const [showBackground, setShowBackground] = useState(false)
  const shown = jobs.filter((j) => showBackground || !j.background)

  return (
    <div>
      <PageHeader title="Activity" subtitle="Everything the app did, newest first. Jobs of one platform run one at a time." />
      <div className="mb-5 flex items-center justify-between">
        <Segmented value={tab} onChange={setTab} options={[{ value: 'jobs', label: 'Jobs' }, { value: 'reddit', label: `Reddit posts${reddit.length ? ` (${reddit.length})` : ''}` }, { value: 'history', label: 'History' }]} />
        {tab === 'jobs' && (
          <label className="flex items-center gap-2 text-[12.5px] text-zinc-500">
            <input type="checkbox" checked={showBackground} onChange={(e) => setShowBackground(e.target.checked)} /> Show background checks
          </label>
        )}
      </div>

      {tab === 'jobs' && (shown.length === 0
        ? <EmptyState icon={<ActivityIcon className="size-6" />} title="Nothing yet">Searches, replies and posts appear here.</EmptyState>
        : (
          <Card className="divide-y divide-zinc-100 p-0 dark:divide-zinc-800">
            {shown.map((job) => {
              const url = resultUrl(job)
              return (
                <div key={job.id} className="flex items-start gap-3 px-5 py-3.5" data-job={job.kind}>
                  <PlatformMark platform={job.platform} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate text-[13px] font-medium">{job.label}</span>
                      <JobBadge job={job} />
                    </div>
                    {job.userName && <p className="text-[11.5px] text-zinc-400">by {job.userName}</p>}
                    {job.error && <p className="selectable mt-1 text-[12.5px] text-red-600 dark:text-red-400">{job.error.message}{job.error.code ? ` [${job.error.code}]` : ''}</p>}
                    {url && (
                      <button className="mt-1 inline-flex items-center gap-1 text-[12.5px] text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => window.jsd.system.openExternal(url)}>
                        {url.replace(/^https:\/\/(www\.)?/, '')} <ExternalLink className="size-3" />
                      </button>
                    )}
                  </div>
                  <div className="shrink-0 text-right text-[11.5px] text-zinc-400">
                    <div>{timeAgo(job.createdAt)}</div>
                    <div>{duration(job.startedAt, job.finishedAt)}</div>
                  </div>
                  {job.status === 'queued' && <Button variant="ghost" onClick={() => window.jsd.jobs.cancel(job.id)}>Cancel</Button>}
                </div>
              )
            })}
          </Card>
        ))}

      {tab === 'history' && (history.length === 0
        ? <EmptyState icon={<ActivityIcon className="size-6" />} title="No history yet">Sign-ins, projects, discovery runs and changes to people appear here.</EmptyState>
        : (
          <Card className="divide-y divide-zinc-100 p-0 dark:divide-zinc-800" >
            {history.map((a) => (
              <div key={a.id} className="flex items-start gap-3 px-5 py-3" data-history={a.action}>
                {a.platform ? <PlatformMark platform={a.platform} size="sm" /> : <span className="size-5 shrink-0" />}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 text-[13px]">
                    <span className="font-medium">{ACTION_LABEL[a.action] || a.action.replace(/_/g, ' ')}</span>
                    {a.status === 'failure' && <Badge tone="bad">Failed</Badge>}
                  </div>
                  {a.detail && <p className="selectable mt-0.5 text-[12.5px] text-zinc-500">{a.detail}</p>}
                </div>
                <div className="shrink-0 text-right text-[11.5px] text-zinc-400"><div>{a.userName || 'App'}</div><div>{timeAgo(a.createdAt)}</div></div>
              </div>
            ))}
          </Card>
        ))}

      {tab === 'reddit' && (reddit.length === 0
        ? <EmptyState icon={<ActivityIcon className="size-6" />} title="No Reddit posts yet">Reddit drafts you open from Compose appear here with their live status.</EmptyState>
        : <div className="grid gap-3">{reddit.map((p) => <RedditPostCard key={p.id} post={p} compact />)}</div>)}
    </div>
  )
}
