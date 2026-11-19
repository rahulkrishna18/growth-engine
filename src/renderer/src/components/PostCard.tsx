import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowBigUp, ExternalLink, Eye, MessageCircle, Repeat2, ThumbsUp } from 'lucide-react'
import { PLATFORM_LABEL, matchLevel, type DiscoveredPost, type MatchLevel, type EngagementCounts, type Platform } from '@shared/types'
import { exactTime, timeAgo } from '../lib/format'
import { ReplyPanel } from './ReplyPanel'
import { Badge, Card, PlatformMark, cx } from './ui'

// ---- engagement: only what the platform gives; unknown is "—", never 0 ----
const COUNT_META: Record<Platform, { key: keyof EngagementCounts; label: string; icon: ReactNode }[]> = {
  linkedin: [
    { key: 'likes', label: 'reactions', icon: <ThumbsUp className="size-3.5" /> },
    { key: 'comments', label: 'comments', icon: <MessageCircle className="size-3.5" /> },
    { key: 'shares', label: 'reposts', icon: <Repeat2 className="size-3.5" /> },
  ],
  reddit: [
    { key: 'likes', label: 'upvotes', icon: <ArrowBigUp className="size-4" /> },
    { key: 'comments', label: 'comments', icon: <MessageCircle className="size-3.5" /> },
  ],
  x: [
    { key: 'likes', label: 'likes', icon: <ThumbsUp className="size-3.5" /> },
    { key: 'comments', label: 'replies', icon: <MessageCircle className="size-3.5" /> },
    { key: 'shares', label: 'reposts', icon: <Repeat2 className="size-3.5" /> },
    { key: 'views', label: 'views', icon: <Eye className="size-3.5" /> },
  ],
}
const compact = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : n >= 10_000 ? `${Math.round(n / 1000)}K` : n >= 1000 ? `${(n / 1000).toFixed(1).replace(/\.0$/, '')}K` : String(n))
export function Engagement({ platform, counts }: { platform: Platform; counts: EngagementCounts }) {
  return (
    <div className="flex items-center gap-4 text-[12px] text-zinc-500" data-engagement>
      {COUNT_META[platform].map(({ key, label, icon }) => {
        const n = counts[key]
        return (
          <span key={key} className="inline-flex items-center gap-1" title={n === null ? `${label}: not available from ${PLATFORM_LABEL[platform]}` : `${n.toLocaleString()} ${label}`} data-count={key}>
            {icon}<span className="tabular-nums">{n === null ? '—' : compact(n)}</span>
          </span>
        )
      })}
    </div>
  )
}

// Long text: clamped, with See more / See less only when it overflows.
export function ExpandableText({ text, lines = 6 }: { text: string; lines?: number }) {
  const ref = useRef<HTMLParagraphElement>(null)
  const [open, setOpen] = useState(false)
  const [overflows, setOverflows] = useState(false)
  // Measured again whenever the text's box changes size: when its screen is
  // shown (hidden, it measures 0 high), when the window or sidebar width
  // changes, and when fonts finish loading. Measured once only, a post first
  // drawn on a hidden screen would never get its "See more".
  useLayoutEffect(() => {
    const el = ref.current
    if (!el || open) return
    const measure = (): void => { if (el.clientHeight > 0) setOverflows(el.scrollHeight > el.clientHeight + 2) }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, open])
  return (
    <div>
      <p ref={ref} className="selectable whitespace-pre-wrap [overflow-wrap:anywhere] text-[13.5px] leading-relaxed text-zinc-700 dark:text-zinc-300" style={open ? undefined : { display: '-webkit-box', WebkitLineClamp: lines, WebkitBoxOrient: 'vertical', overflow: 'hidden' }} data-post-body>
        {text || '(no text)'}
      </p>
      {(overflows || open) && (
        <button onClick={() => setOpen(!open)} className="mt-1 text-[12.5px] font-medium text-indigo-600 hover:underline dark:text-indigo-400" data-see-more>{open ? 'See less' : 'See more'}</button>
      )}
    </div>
  )
}

// The AI's match with the product (T02): strong 70+, moderate 40–69, weak below 40.
const MATCH_BADGE: Record<MatchLevel, { label: string; tone: 'ok' | 'warn' | 'neutral'; why: string }> = {
  strong: { label: 'Strong match', tone: 'ok', why: 'Why it matches' },
  moderate: { label: 'Moderate match', tone: 'warn', why: 'Why it is a moderate match' },
  weak: { label: 'Weak match', tone: 'neutral', why: 'Why it is a weak match' },
}

export function PostCard({ post, onStatus }: { post: DiscoveredPost; onStatus(status: DiscoveredPost['status']): void }) {
  const matched = [...new Set(post.keywordMatches.flat())]
  return (
    <Card className={cx('min-w-0 p-0', post.status === 'dismissed' && 'opacity-70')}>
      <div className="p-5" data-post={post.id}>
        <div className="flex items-start gap-3">
          <PlatformMark platform={post.platform} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-baseline gap-x-2">
              <span className="font-semibold" data-post-author>{post.author || 'Unknown author'}</span>
              {post.community && <span className="text-[12.5px] text-zinc-500">r/{post.community}</span>}
              {post.status === 'commented' && <Badge tone="ok">Commented</Badge>}
              {post.status === 'dismissed' && <Badge tone="neutral" icon={false}>Dismissed</Badge>}
              {post.match && <span title={post.match.why} data-match-score={post.match.score}><Badge tone={MATCH_BADGE[matchLevel(post.match.score)].tone} icon={false}>{MATCH_BADGE[matchLevel(post.match.score)].label} · {post.match.score}</Badge></span>}
            </div>
            {post.authorHeadline && <div className="truncate text-[12px] text-zinc-500">{post.authorHeadline}</div>}
            <div className="mt-0.5 text-[11.5px] text-zinc-400" data-post-times>
              <span title={post.postedAt ? `${post.postedAtApprox ? 'Estimated from' : 'Posted'} ${post.postedAtApprox ? `“${post.relativeTime}” when it was found` : exactTime(post.postedAt)}` : 'The platform did not show when it was posted'}>
                {post.postedAt ? `Posted ${post.postedAtApprox ? 'about ' : ''}${timeAgo(post.postedAt)}` : 'Posting time unknown'}
              </span>
              <span className="mx-1.5">·</span>
              <span title={exactTime(post.fetchedAt)}>Found {timeAgo(post.fetchedAt)}{post.source === 'web' ? ' by AI web search' : ''}</span>
            </div>
          </div>
          <button className="inline-flex shrink-0 items-center gap-1 text-[12.5px] text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => window.jsd.system.openExternal(post.url)}>
            Open <ExternalLink className="size-3.5" />
          </button>
        </div>

        {post.match?.why && <p className="mt-2 text-[12.5px] text-zinc-500" data-match-why>{MATCH_BADGE[matchLevel(post.match.score)].why}: {post.match.why}</p>}
        {post.source === 'web' && <p className="mt-2 text-[12px] text-zinc-500">The text below is the search result's excerpt; open the post to read all of it.</p>}
        {post.title && <h3 className="selectable mt-3 text-[15px] font-semibold leading-snug [overflow-wrap:anywhere]" data-post-title>{post.title}</h3>}
        <div className="mt-2"><ExpandableText text={post.body} /></div>

        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2">
          <Engagement platform={post.platform} counts={post.counts} />
          {matched.length > 0 && (
            <div className="flex flex-wrap gap-1" title="Your keywords found in this post">
              {matched.slice(0, 6).map((k) => <span key={k} className="rounded bg-indigo-50 px-1.5 py-0.5 text-[11px] text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300">{k}</span>)}
            </div>
          )}
        </div>
      </div>

      <ReplyPanel post={post} onStatus={onStatus} />
    </Card>
  )
}
