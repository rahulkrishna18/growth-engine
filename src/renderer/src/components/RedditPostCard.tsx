import { useState } from 'react'
import { Check, Copy, ExternalLink, Link, RefreshCw } from 'lucide-react'
import type { RedditPost } from '@shared/types'
import { timeAgo } from '../lib/format'
import { Badge, Button, Card, Input, cx } from './ui'

const STEPS = ['Draft in Chrome', 'Posted', 'Verified'] as const
function step(post: RedditPost): number {
  if (post.status === 'draft_open') return 0
  if (post.status === 'submitted' || post.status === 'unconfirmed') return 1
  return 2
}
export function RedditStatusBadge({ post }: { post: RedditPost }) {
  switch (post.status) {
    case 'draft_open': return <Badge tone="busy">Waiting for you to post</Badge>
    case 'submitted': return <Badge tone="busy">Verifying</Badge>
    case 'live': return <Badge tone="ok">Live</Badge>
    case 'removed': return <Badge tone="bad">{post.removedBy === 'deleted' ? 'Deleted' : 'Removed'}</Badge>
    case 'unconfirmed': return <Badge tone="warn">Not confirmed</Badge>
    default: return <Badge tone="neutral">Cancelled</Badge>
  }
}

export function RedditPostCard({ post, compact = false }: { post: RedditPost; compact?: boolean }) {
  const [url, setUrl] = useState('')
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const act = async (name: string, fn: () => Promise<{ ok: boolean; error?: string }>) => {
    setBusy(name); setError('')
    const r = await fn()
    setBusy('')
    if (!r.ok) setError(r.error || 'Failed.')
  }
  const copy = (name: string, text: string) => act(name, async () => { await window.jsd.system.copy(text); return { ok: true } })
  const current = step(post)
  const finished = post.status === 'live' || post.status === 'removed'

  return (
    <Card className={compact ? 'p-4' : ''}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12.5px] font-medium text-zinc-500">r/{post.subreddit}</span>
        <span data-reddit-status={post.status}><RedditStatusBadge post={post} /></span>
        <span className="ml-auto text-[11.5px] text-zinc-400">{timeAgo(post.createdAt)}</span>
      </div>
      <h3 className="selectable mt-1.5 text-[14.5px] font-semibold">{post.title}</h3>

      {!compact && post.status !== 'cancelled' && (
        <ol className="mt-4 flex items-center gap-2 text-[12px]">
          {STEPS.map((label, i) => (
            <li key={label} className="flex items-center gap-2">
              <span className={cx('flex size-5 items-center justify-center rounded-full text-[10.5px] font-semibold',
                i < current || (i === current && finished) ? 'bg-emerald-500 text-white' : i === current ? 'bg-indigo-600 text-white' : 'bg-zinc-200 text-zinc-500 dark:bg-zinc-800')}>
                {i < current || (i === current && finished) ? <Check className="size-3" /> : i + 1}
              </span>
              <span className={i <= current ? 'font-medium' : 'text-zinc-400'}>{label}</span>
              {i < STEPS.length - 1 && <span className="h-px w-8 bg-zinc-300 dark:bg-zinc-700" />}
            </li>
          ))}
        </ol>
      )}

      {post.note && <p className="selectable mt-3 text-[13px] text-zinc-600 dark:text-zinc-400" data-reddit-note>{post.note}</p>}
      {post.status === 'draft_open' && !compact && (
        <p className="mt-2 text-[12.5px] text-zinc-500">
          Chrome is open on r/{post.subreddit} with your draft{post.prefilled ? '' : ' (title only; the body was too long for the link)'}.
          If a field is empty there, copy it from here and paste.{post.flair ? ` Choose the flair “${post.flair}”.` : ''} Click <b>Post</b> in Chrome; the app notices and closes Chrome for you.
        </p>
      )}
      {post.url && (
        <button className="mt-2 inline-flex items-center gap-1 text-[13px] text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => window.jsd.system.openExternal(post.url!)}>
          {post.url.replace(/^https:\/\/www\./, '')} <ExternalLink className="size-3.5" />
        </button>
      )}

      <div className="mt-4 flex flex-wrap items-center gap-2">
        {post.status === 'draft_open' && <>
          <Button variant="secondary" icon={<Copy className="size-4" />} busy={busy === 'title'} onClick={() => copy('title', post.title)}>Copy title</Button>
          {post.text && <Button variant="secondary" icon={<Copy className="size-4" />} busy={busy === 'body'} onClick={() => copy('body', post.text)}>Copy body</Button>}
          <Button icon={<Check className="size-4" />} busy={busy === 'posted'} onClick={() => act('posted', () => window.jsd.reddit.markPosted(post.id))} data-reddit-posted>I've posted</Button>
          <Button variant="ghost" busy={busy === 'cancel'} onClick={() => act('cancel', () => window.jsd.reddit.cancel(post.id))}>Cancel draft</Button>
        </>}
        {(post.status === 'submitted' || post.status === 'live' || post.status === 'removed' || post.status === 'unconfirmed') && (
          <Button variant="secondary" icon={<RefreshCw className="size-4" />} busy={busy === 'recheck'} onClick={() => act('recheck', () => window.jsd.reddit.recheck(post.id))}>Check again</Button>
        )}
        {post.status === 'unconfirmed' && !post.thingId && (
          <Button variant="ghost" busy={busy === 'cancel'} title="You marked it as posted but did not post it: take it back" onClick={async () => {
            if (!await window.jsd.system.confirm('Not posted after all?', 'The post is taken back: it no longer counts in Reports or the daily count.')) return
            await act('cancel', () => window.jsd.reddit.cancel(post.id))
          }} data-reddit-not-posted-after-all>Not posted after all</Button>
        )}
        {post.checkedAt && <span className="text-[11.5px] text-zinc-400">Checked {timeAgo(post.checkedAt)}</span>}
      </div>
      {(post.status === 'unconfirmed' || (post.status === 'draft_open' && !compact)) && (
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); act('url', () => window.jsd.reddit.submitUrl(post.id, url)) }}>
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="Or paste the post's link: https://www.reddit.com/r/…/comments/…" />
          <Button variant="secondary" type="submit" icon={<Link className="size-4" />} busy={busy === 'url'} disabled={!url.trim()}>Verify link</Button>
        </form>
      )}
      {error && <p className="mt-2 text-[12.5px] text-red-600 dark:text-red-400">{error}</p>}
    </Card>
  )
}
