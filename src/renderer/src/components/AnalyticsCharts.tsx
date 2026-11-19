// Charts for the Analytics screen (plain SVG, as in ReportParts). Likes,
// replies and reposts keep one fixed colour each (--viz-* in styles.css);
// views are a different measure and get their own chart, never a second
// axis. Trend charts have a hover readout; the numbers are also in the tables.
import { useState, type ReactNode } from 'react'
import type { EngagementMetrics } from '@shared/types'
import { cx } from './ui'

export type MetricKey = keyof EngagementMetrics
export interface Series { key: MetricKey; label: string; color: string }
export const SERIES: Record<MetricKey, Series> = {
  likes: { key: 'likes', label: 'Likes / reactions', color: 'var(--viz-likes)' },
  replies: { key: 'replies', label: 'Replies', color: 'var(--viz-replies)' },
  shares: { key: 'shares', label: 'Reposts', color: 'var(--viz-shares)' },
  views: { key: 'views', label: 'Views', color: 'var(--viz-views)' },
}
export const ENGAGEMENT: Series[] = [SERIES.likes, SERIES.replies, SERIES.shares]

const fmt = (n: number): string => n.toLocaleString('en-US')

export function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null
  return (
    <div className="flex flex-wrap gap-4 text-[11.5px] text-zinc-500" data-legend>
      {series.map((s) => <span key={s.key} className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-sm" style={{ background: s.color }} />{s.label}</span>)}
    </div>
  )
}

// The hover readout: values first, then what they are; text in ink colours.
function Readout({ x, title, rows }: { x: number; title: string; rows: { s: Series; v: number | null }[] }) {
  return (
    <div className="pointer-events-none absolute top-1 z-10 min-w-36 -translate-x-1/2 rounded-lg border border-zinc-200 bg-white px-2.5 py-2 text-[11.5px] shadow-md dark:border-zinc-700 dark:bg-zinc-900"
      style={{ left: `${Math.min(88, Math.max(12, x))}%` }} data-readout>
      <div className="mb-1 text-zinc-500">{title}</div>
      {rows.map(({ s, v }) => (
        <div key={s.key} className="flex items-center gap-2">
          <span className="size-2 rounded-sm" style={{ background: s.color }} />
          <b className="tabular-nums text-zinc-900 dark:text-zinc-100">{v === null ? 'N/A' : fmt(v)}</b>
          <span className="text-zinc-500">{s.label}</span>
        </div>
      ))}
    </div>
  )
}

// One item's readings over time: a line per series, a crosshair on hover.
export function TrendLines({ points, series, label }: { points: ({ at: number } & EngagementMetrics)[]; series: Series[]; label: string }) {
  const [hover, setHover] = useState<number | null>(null)
  const W = 640; const H = 150; const top = 10; const bottom = 20; const left = 30; const right = 8
  if (!points.length || !series.length) return <div className="py-8 text-center text-[12.5px] text-zinc-500">No readings yet.</div>
  const t0 = points[0].at; const t1 = Math.max(points[points.length - 1].at, t0 + 1)
  const values = points.flatMap((p) => series.map((s) => p[s.key] ?? 0))
  // Reddit scores can drop below zero, so the scale starts at the lowest reading when it is negative.
  const max = Math.max(1, ...values); const min = Math.min(0, ...values)
  const x = (t: number): number => (points.length === 1 ? (left + W - right) / 2 : left + (W - left - right) * ((t - t0) / (t1 - t0)))
  const y = (v: number): number => top + (H - top - bottom) * ((max - v) / (max - min))
  const near = (px: number): number => points.reduce((best, p, i) => (Math.abs(x(p.at) - px) < Math.abs(x(points[best].at) - px) ? i : best), 0)
  return (
    <div className="relative" onMouseLeave={() => setHover(null)}>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-40 w-full" role="img" aria-label={label}
        onMouseMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); setHover(near(((e.clientX - r.left) / r.width) * W)) }}>
        {[0.5, 1].map((f) => <line key={f} x1={left} x2={W - right} y1={y(max * f)} y2={y(max * f)} className="stroke-zinc-200 dark:stroke-zinc-800" strokeDasharray="3 4" />)}
        {[...new Set([min, 0, max])].map((v) => <text key={v} x={left - 6} y={y(v) + 3} textAnchor="end" className="fill-zinc-400 text-[9px] tabular-nums">{fmt(v)}</text>)}
        <line x1={left} x2={W - right} y1={y(0)} y2={y(0)} className="stroke-zinc-300 dark:stroke-zinc-700" />
        {series.map((s) => (
          <polyline key={s.key} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" style={{ stroke: s.color }}
            points={points.filter((p) => p[s.key] !== null).map((p) => `${x(p.at)},${y(p[s.key] as number)}`).join(' ')} />
        ))}
        {hover !== null && (
          <g pointerEvents="none">
            <line x1={x(points[hover].at)} x2={x(points[hover].at)} y1={top} y2={H - bottom} className="stroke-zinc-400" strokeWidth={1} />
            {series.filter((s) => points[hover][s.key] !== null).map((s) => (
              <circle key={s.key} cx={x(points[hover].at)} cy={y(points[hover][s.key] as number)} r={4} strokeWidth={2} style={{ fill: s.color, stroke: 'var(--viz-surface)' }} />
            ))}
          </g>
        )}
        <text x={left} y={H - 4} className="fill-zinc-400 text-[9px]">{new Date(t0).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</text>
        <text x={W - right} y={H - 4} textAnchor="end" className="fill-zinc-400 text-[9px]">{new Date(t1).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })}</text>
      </svg>
      {hover !== null && (
        <Readout x={(x(points[hover].at) / W) * 100} title={new Date(points[hover].at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
          rows={series.map((s) => ({ s, v: points[hover][s.key] }))} />
      )}
    </div>
  )
}

// A tiny trend of total engagement; no axes, the number sits beside it.
export function Sparkline({ values, className }: { values: number[]; className?: string }) {
  if (values.length < 2) return <span className={cx('inline-block h-4 w-16', className)} />
  const W = 64; const H = 16
  const min = Math.min(...values); const max = Math.max(...values); const span = Math.max(1, max - min)
  const pts = values.map((v, i) => `${(i / (values.length - 1)) * W},${H - 2 - ((v - min) / span) * (H - 4)}`).join(' ')
  return <svg viewBox={`0 0 ${W} ${H}`} className={cx('inline-block h-4 w-16 text-zinc-400', className)} aria-hidden><polyline points={pts} fill="none" stroke="currentColor" strokeWidth={1.5} strokeLinejoin="round" /></svg>
}

// A group's engagement as one stacked bar, scaled to the largest group.
export function StackBar({ m, max }: { m: EngagementMetrics; max: number }) {
  const parts = ENGAGEMENT.map((s) => ({ s, v: Math.max(0, m[s.key] ?? 0) })).filter((p) => p.v > 0)
  const total = parts.reduce((n, p) => n + p.v, 0)
  if (!total) return <div className="h-2 w-full rounded-full bg-zinc-100 dark:bg-zinc-800" />
  return (
    <div className="flex h-2 w-full gap-[2px]" title={parts.map((p) => `${fmt(p.v)} ${p.s.label}`).join(' · ')}>
      <div className="flex h-2 gap-[2px]" style={{ width: `${Math.max(2, (total / Math.max(1, max)) * 100)}%` }}>
        {parts.map((p, i) => <div key={p.s.key} className={cx('h-2', i === parts.length - 1 && 'rounded-r-full', i === 0 && 'rounded-l-full')} style={{ width: `${(p.v / total) * 100}%`, background: p.s.color }} />)}
      </div>
    </div>
  )
}
