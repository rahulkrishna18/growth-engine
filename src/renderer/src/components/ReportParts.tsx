// Pieces shared by the dashboard and the Reports screen: number tiles, tables
// of counts, simple SVG charts (no chart library) and the expandable action row.
import { useState, type ReactNode } from 'react'
import { ChevronDown, ExternalLink, Sparkles } from 'lucide-react'
import { MATCH_LABEL, PLATFORM_LABEL, matchLevel, type ReportCounts, type ReportGroup, type ReportRow } from '@shared/types'
import { ACTION_LABEL, COUNT_LABEL, PROMOTION_TEXT, STATUS_LABEL, stamp } from '@shared/report-labels'
import { exactTime, timeAgo } from '../lib/format'
import { Badge, PlatformMark, cx } from './ui'

export const countLabel = (k: keyof ReportCounts): string => COUNT_LABEL.find(([key]) => key === k)![1]
const statusTone = (r: ReportRow): 'ok' | 'bad' | 'warn' | 'neutral' => (r.ok ? 'ok' : r.status === 'unconfirmed' ? 'warn' : 'bad')

export function Tile({ label, value, sub, hint }: { label: string; value: ReactNode; sub?: ReactNode; hint?: string }) {
  return (
    <div className="rounded-xl border border-zinc-200 bg-white px-4 py-3 shadow-sm dark:border-zinc-800 dark:bg-zinc-900" title={hint}>
      <div className="text-[12px] text-zinc-500">{label}</div>
      <div className="mt-0.5 text-[24px] font-semibold tabular-nums tracking-tight" data-tile-value>{value}</div>
      {sub && <div className="text-[11.5px] text-zinc-500">{sub}</div>}
    </div>
  )
}

// A change against the previous period: ↑ 3 / ↓ 2 / no change.
export function Trend({ now, before }: { now: number; before: number }) {
  if (now === before) return <span className="text-zinc-400">same as the 7 days before</span>
  const up = now > before
  return <span className={up ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'} title={`The 7 days before: ${before}`}>{up ? '↑' : '↓'} {Math.abs(now - before)} {up ? 'more' : 'fewer'} than the 7 days before</span>
}

export function GroupTable({ groups, columns, testId }: { groups: ReportGroup[]; columns: (keyof ReportCounts)[]; testId?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[12.5px]" data-group-table={testId}>
        <thead>
          <tr className="border-b border-zinc-200 text-left text-[11.5px] text-zinc-500 dark:border-zinc-800">
            <th className="py-1.5 pr-3 font-medium" />
            {columns.map((c) => <th key={c} className="px-2 py-1.5 text-right font-medium">{countLabel(c)}</th>)}
          </tr>
        </thead>
        <tbody>
          {groups.map((g) => (
            <tr key={g.key} className="border-b border-zinc-100 last:border-0 dark:border-zinc-800/60" data-group={g.key}>
              <td className="whitespace-nowrap py-1.5 pr-3 font-medium">{g.label}</td>
              {columns.map((c) => <td key={c} className={cx('px-2 py-1.5 text-right tabular-nums', !g.counts[c] && 'text-zinc-300 dark:text-zinc-700')}>{g.counts[c]}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

// Daily bars: comments and posts stacked, posts found as a thin line of dots.
export function DayChart({ days }: { days: ReportGroup[] }) {
  const W = 720
  const H = 150
  const top = 10
  const bottom = 22
  const max = Math.max(1, ...days.map((d) => d.counts.comments + d.counts.posts), ...days.map((d) => d.counts.found))
  const step = W / Math.max(1, days.length)
  const bar = Math.max(3, Math.min(18, step * 0.62))
  const y = (v: number): number => top + (H - top - bottom) * (1 - v / max)
  const short = (key: string): string => { const [, m, d] = key.split('-'); return `${Number(d)}/${Number(m)}` }
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="h-44 w-full" role="img" aria-label="Comments and posts per day" data-day-chart>
      {[0.5, 1].map((f) => <line key={f} x1={0} x2={W} y1={y(max * f)} y2={y(max * f)} className="stroke-zinc-200 dark:stroke-zinc-800" strokeDasharray="3 4" />)}
      <text x={2} y={y(max) - 2} className="fill-zinc-400 text-[9px]">{max}</text>
      {days.map((d, i) => {
        const x = i * step + (step - bar) / 2
        const c = d.counts.comments
        const p = d.counts.posts
        return (
          <g key={d.key}>
            <title>{`${d.label}: ${c} comments, ${p} posts, ${d.counts.found} found`}</title>
            <rect x={i * step} y={top} width={step} height={H - top - bottom} fill="transparent" />
            {c > 0 && <rect x={x} y={y(c)} width={bar} height={y(0) - y(c)} rx={2} className="fill-indigo-500" />}
            {p > 0 && <rect x={x} y={y(c + p)} width={bar} height={y(c) - y(c + p)} rx={2} className="fill-emerald-500" />}
            {d.counts.found > 0 && <circle cx={x + bar / 2} cy={y(d.counts.found)} r={2} className="fill-zinc-400" />}
            {(i % 5 === 0 || i === days.length - 1) && <text x={x + bar / 2} y={H - 6} textAnchor="middle" className="fill-zinc-400 text-[9px]">{short(d.key)}</text>}
          </g>
        )
      })}
      <line x1={0} x2={W} y1={y(0)} y2={y(0)} className="stroke-zinc-300 dark:stroke-zinc-700" />
    </svg>
  )
}
export function ChartKey() {
  return (
    <div className="flex flex-wrap gap-4 text-[11.5px] text-zinc-500">
      <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-indigo-500" />Comments</span>
      <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-emerald-500" />Posts</span>
      <span className="inline-flex items-center gap-1.5"><span className="size-2 rounded-full bg-zinc-400" />Posts found</span>
    </div>
  )
}

// Horizontal bars: comments and posts per group.
export function GroupBars({ groups, empty }: { groups: ReportGroup[]; empty: string }) {
  const max = Math.max(1, ...groups.map((g) => g.counts.comments + g.counts.posts))
  const shown = groups.filter((g) => g.counts.comments + g.counts.posts + g.counts.found > 0)
  if (!shown.length) return <p className="text-[12.5px] text-zinc-500">{empty}</p>
  return (
    <div className="grid gap-2.5">
      {shown.slice(0, 8).map((g) => (
        <div key={g.key} data-bar={g.key}>
          <div className="mb-1 flex items-baseline justify-between gap-2 text-[12.5px]">
            <span className="truncate font-medium">{g.label}</span>
            <span className="shrink-0 tabular-nums text-zinc-500">{g.counts.comments} comments · {g.counts.posts} posts · {g.counts.found} found</span>
          </div>
          <div className="flex h-2 overflow-hidden rounded-full bg-zinc-100 dark:bg-zinc-800">
            <div className="bg-indigo-500" style={{ width: `${(g.counts.comments / max) * 100}%` }} />
            <div className="bg-emerald-500" style={{ width: `${(g.counts.posts / max) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  )
}

// Long texts wrap (also long words and links) and scroll inside a box, so a
// post's full text never widens the page.
function Detail({ label, children, long }: { label: string; children: ReactNode; long?: boolean }) {
  return (
    <div className="min-w-0">
      <div className="text-[11px] font-semibold uppercase tracking-wide text-zinc-400">{label}</div>
      <div className={cx('selectable mt-0.5 whitespace-pre-wrap text-[12.5px] leading-relaxed text-zinc-700 [overflow-wrap:anywhere] dark:text-zinc-300', long && 'max-h-72 overflow-y-auto rounded-lg border border-zinc-100 bg-zinc-50/60 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-800/30')}>{children}</div>
    </div>
  )
}

// One action; click to see what it replied to, the AI's reasons and the draft.
export function ActionRow({ row, showPerson }: { row: ReportRow; showPerson: boolean }) {
  const [open, setOpen] = useState(false)
  const text = row.action === 'post' && row.title ? row.title : row.text
  return (
    <div className="border-b border-zinc-100 last:border-0 dark:border-zinc-800/60" data-action={row.id}>
      <button onClick={() => setOpen(!open)} className="flex w-full items-start gap-3 px-1 py-2.5 text-left hover:bg-zinc-50 dark:hover:bg-zinc-800/30" data-action-toggle>
        <PlatformMark platform={row.platform} size="sm" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px]">
            <span className="font-medium">{ACTION_LABEL[row.action]}</span>
            <Badge tone={statusTone(row)} icon={false}>{STATUS_LABEL[row.status] || row.status}</Badge>
            {row.edited !== null && <span className="inline-flex items-center gap-1 text-[11.5px] text-indigo-600 dark:text-indigo-400"><Sparkles className="size-3" />{row.edited ? 'AI draft, edited' : 'AI draft'}</span>}
            <span className="text-zinc-500">{row.projectName}{showPerson ? ` · ${row.userName}` : ''}</span>
          </div>
          <p className="mt-0.5 truncate text-[12.5px] text-zinc-600 dark:text-zinc-400">{text || (row.replyTo?.title ?? '') || row.url}</p>
        </div>
        <span className="shrink-0 text-[11.5px] text-zinc-400" title={exactTime(row.at)}>{timeAgo(row.at)}</span>
        <ChevronDown className={cx('mt-0.5 size-4 shrink-0 text-zinc-400 transition', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="grid gap-x-6 gap-y-3 px-1 pb-4 pl-9 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]" data-action-detail>
          <div className="grid min-w-0 content-start gap-3">
            <div className="flex flex-wrap items-center gap-2 text-[12px] text-zinc-500">
              <span>{stamp(row.at)} · {PLATFORM_LABEL[row.platform]}</span>
              {row.url && <button className="inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => window.jsd.system.openExternal(row.url)}>Open <ExternalLink className="size-3" /></button>}
            </div>
            {row.replyTo && (
              <Detail long label={`Replied to ${row.replyTo.author || 'a post'}${row.replyTo.community ? ` in r/${row.replyTo.community}` : ''}`}>
                {row.replyTo.title && <b className="block">{row.replyTo.title}</b>}
                {row.replyTo.text.length > 700 ? `${row.replyTo.text.slice(0, 700)}…` : row.replyTo.text}
                <span className="mt-1 block text-[11.5px] text-zinc-400">
                  {row.replyTo.postedAt ? `Posted ${row.replyTo.postedAtApprox ? 'about ' : ''}${stamp(row.replyTo.postedAt)}` : 'Posting time unknown'}{row.replyTo.foundAt ? ` · found ${stamp(row.replyTo.foundAt)}` : ''}
                </span>
              </Detail>
            )}
            {row.match && <Detail label={`${MATCH_LABEL[matchLevel(row.match.score)]} · ${row.match.score}`}>{row.match.why ? `Why it matches: ${row.match.why}` : ''}</Detail>}
            {row.error && !row.ok && <Detail label="What went wrong">{row.error}</Detail>}
          </div>
          <div className="grid min-w-0 content-start gap-3">
            {row.title && <Detail label={row.community ? `Title · r/${row.community}` : 'Title'}>{row.title}</Detail>}
            {row.text && <Detail long label={row.action === 'comment' ? 'Comment' : row.action === 'post_edited' ? 'New text' : 'Text'}>{row.text}</Detail>}
            {row.aiDraft && row.edited && <Detail long label="The AI draft it started from">{row.aiDraft}</Detail>}
            {row.whyComment && <Detail label={row.action === 'comment' ? 'Why this comment?' : 'Why the AI wrote it this way'}>{row.whyComment}</Detail>}
            {row.promotionType && <Detail label="Mention of the project">{PROMOTION_TEXT[row.promotionType] || row.promotionType}</Detail>}
          </div>
        </div>
      )}
    </div>
  )
}
