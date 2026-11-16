import { useMemo, useState } from 'react'
import { ClipboardCopy, ExternalLink, Lightbulb, MessageSquare, Search, Sparkles } from 'lucide-react'
import { MAX_POSTS_PER_PHRASE, PLATFORMS, PLATFORM_LABEL, type DiscoveredPost, type FoundPost, type Platform } from '@shared/types'
import { normalizeFoundPost, type RawFoundPost } from '@shared/normalize'
import { Engagement, ExpandableText } from '../components/PostCard'
import { ReplyPanel } from '../components/ReplyPanel'
import { Badge, Button, Card, EmptyState, Field, Input, Notice, PageHeader, PlatformMark, Segmented, Select, Textarea, cx } from '../components/ui'
import { outcomeError, when } from '../lib/format'
import { useStore } from '../lib/store'

const lines = (v: string): string[] => v.split('\n').map((s) => s.trim()).filter(Boolean)
// Comment limits from browser.js (commentLengthLimit); X has none there.
const COMMENT_LIMIT: Partial<Record<Platform, number>> = { linkedin: 3000, reddit: 10000 }

export function Discover() {
  const { accounts } = useStore()
  const [platform, setPlatform] = useState<Platform>('reddit')
  const [queries, setQueries] = useState('customer support software')
  const [mustContain, setMustContain] = useState('')
  const [limit, setLimit] = useState(10)
  const [sort, setSort] = useState('relevance')
  // The last 7 days by default on every platform, as for new projects.
  const [time, setTime] = useState('week')
  const [datePosted, setDatePosted] = useState('past-week')
  const [xTime, setXTime] = useState('week')
  const [order, setOrder] = useState('latest')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [results, setResults] = useState<{ platform: Platform; posts: FoundPost[]; ms: number } | null>(null)

  const search = async () => {
    setBusy(true); setError('')
    const r = await window.jsd.jobs.run<{ posts: FoundPost[]; ms: number }>({
      kind: 'discover', platform,
      label: `Search ${PLATFORM_LABEL[platform]}: ${lines(queries).join(', ').slice(0, 60)}`,
      args: { queries: lines(queries), mustContain: lines(mustContain), limit, filters: { sort, time: platform === 'x' ? xTime : time, datePosted, order } },
    })
    setBusy(false)
    if (r.ok) setResults({ platform, posts: r.value.posts, ms: r.value.ms })
    else setError(outcomeError(r))
  }

  return (
    <div>
      <PageHeader title="Quick search" subtitle="Search without saving the results. Suggest a reply or Why this post? keeps that one post in the current project's Discovery, so its AI drafts and your reply are tracked." />
      <Card className="mb-6">
        <form onSubmit={(e) => { e.preventDefault(); search() }} className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Segmented value={platform} onChange={setPlatform}
              options={PLATFORMS.map((p) => ({ value: p, label: <><PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}</> }))} />
            {accounts[platform].state !== 'connected' && <Badge tone="warn">{PLATFORM_LABEL[platform]} is not connected</Badge>}
          </div>
          <div className="grid gap-4 md:grid-cols-2">
            <Field label="Search phrases" hint="one per line"><Textarea rows={3} value={queries} onChange={(e) => setQueries(e.target.value)} /></Field>
            <Field label="Must contain" hint="optional · one group per line, commas = any of"><Textarea rows={3} value={mustContain} onChange={(e) => setMustContain(e.target.value)} placeholder="support, helpdesk, ticket" /></Field>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {platform === 'reddit' && <>
              <Field label="Sort" className="w-36"><Select value={sort} onChange={(e) => setSort(e.target.value)}>{['relevance', 'new', 'hot', 'top', 'comments'].map((o) => <option key={o}>{o}</option>)}</Select></Field>
              <Field label="Time" className="w-32"><Select value={time} onChange={(e) => setTime(e.target.value)}>{['day', 'week', 'month', 'year', 'all'].map((o) => <option key={o}>{o}</option>)}</Select></Field>
            </>}
            {platform === 'linkedin' && <Field label="Date posted" className="w-40"><Select value={datePosted} onChange={(e) => setDatePosted(e.target.value)}>
              <option value="">any time</option><option value="past-24h">past 24 hours</option><option value="past-week">past week</option><option value="past-month">past month</option></Select></Field>}
            {platform === 'x' && <>
              <Field label="Order" className="w-32"><Select value={order} onChange={(e) => setOrder(e.target.value)}><option value="latest">latest</option><option value="top">top</option></Select></Field>
              <Field label="Date posted" className="w-40"><Select value={xTime} onChange={(e) => setXTime(e.target.value)} data-quick-x-time>
                <option value="all">any time</option><option value="day">past 24 hours</option><option value="week">past week</option><option value="month">past month</option></Select></Field>
            </>}
            {platform !== 'linkedin' && <Field label="Limit per phrase" className="w-32"><Input type="number" min={1} max={MAX_POSTS_PER_PHRASE} value={limit} onChange={(e) => setLimit(Math.min(MAX_POSTS_PER_PHRASE, Number(e.target.value) || 10))} /></Field>}
            <Button type="submit" busy={busy} icon={<Search className="size-4" />} className="ml-auto" data-search>Search</Button>
          </div>
        </form>
      </Card>

      {error && <div className="mb-5" data-search-error><Notice tone="bad">{error}</Notice></div>}
      {results && (
        <div className="mb-3 flex items-center gap-2 text-[13px] text-zinc-500">
          <PlatformMark platform={results.platform} size="sm" /> {results.posts.length} posts · {(results.ms / 1000).toFixed(1)} s
        </div>
      )}
      {results && results.posts.length === 0 && <EmptyState icon={<Search className="size-6" />} title="No posts matched">Try other phrases, or remove the "must contain" groups.</EmptyState>}
      {!results && !error && <EmptyState icon={<Search className="size-6" />} title="No search yet">Pick a platform, enter phrases and search. Results show the author, date, link and full text.</EmptyState>}
      <div className="grid grid-cols-1 gap-4">
        {results?.posts.map((post) => <PostCard key={post.url} post={post} />)}
      </div>
    </div>
  )
}

function PostCard({ post: found }: { post: FoundPost }) {
  // Same cleaning as the Inbox: LinkedIn's own header and footer removed, no
  // duplicate title, counts read where the platform gives them.
  const post = useMemo(() => {
    const clean = normalizeFoundPost(found as unknown as RawFoundPost, Date.now())
    return { ...found, title: clean.title, body: clean.body, counts: clean.counts }
  }, [found])
  const { currentProject, ai, auth } = useStore()
  const [text, setText] = useState('')
  const [status, setStatus] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const limit = COMMENT_LIMIT[post.platform]
  // AI drafts need the post kept in a project: the current one (its facts and
  // brand rules guide the AI). Then the Inbox's reply panel takes over here.
  const [kept, setKept] = useState<{ post: DiscoveredPost; start: 'suggest' | 'why'; project: string } | null>(null)
  const [saving, setSaving] = useState(false)
  const aiReady = !!ai?.configured
  const notReady = !currentProject ? 'Choose or create a project first (sidebar).' : auth?.user?.role === 'admin' ? 'Add the AI key in Settings → AI first.' : 'AI is not set up yet; ask an administrator.'
  const keep = async (start: 'suggest' | 'why') => {
    if (!currentProject) return
    setSaving(true); setStatus(null)
    const r = await window.jsd.posts.saveFound(currentProject.id, found)
    setSaving(false)
    if (r.ok) setKept({ post: r.value, start, project: currentProject.name })
    else setStatus({ tone: 'bad', text: r.error })
  }
  const setPostStatus = async (s: DiscoveredPost['status']) => {
    if (!kept) return
    const r = await window.jsd.posts.setStatus(kept.post.id, s)
    if (r.ok) setKept({ ...kept, post: r.value })
  }

  // Not posted by the app: copied, and the post opened on its site to paste it.
  // To track the reply, keep the post in a project (Suggest a reply / Why this post?).
  const copyOpen = async () => {
    const comment = text.trim()
    if (!comment) return
    await window.jsd.system.copy(comment)
    await window.jsd.system.openExternal(post.url)
    setStatus({ tone: 'ok', text: `Copied. Paste it on ${PLATFORM_LABEL[post.platform]} and post it there.` })
  }

  return (
    <Card>
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-zinc-500">
        <PlatformMark platform={post.platform} size="sm" />
        <span className="font-semibold text-zinc-800 dark:text-zinc-200">{post.author || 'Unknown author'}</span>
        {post.headline && <span className="max-w-xs truncate">{post.headline}</span>}
        {post.community && <span>r/{post.community}</span>}
        <span>· {when(post.postedAt, post.relativeTime)}</span>
        <button className="ml-auto inline-flex items-center gap-1 text-indigo-600 hover:underline dark:text-indigo-400" onClick={() => window.jsd.system.openExternal(post.url)}>
          Open <ExternalLink className="size-3.5" />
        </button>
      </div>
      {post.title && <h3 className="selectable mb-1 text-[14.5px] font-semibold">{post.title}</h3>}
      <ExpandableText text={post.body} lines={4} />
      <div className="mt-2"><Engagement platform={post.platform} counts={post.counts} /></div>
      {kept ? (
        <div className="-mx-5 -mb-5 mt-4" data-quick-kept>
          <div className="border-t border-zinc-100 px-5 pt-3 text-[12px] text-zinc-500 dark:border-zinc-800">Saved to the {kept.project} Discovery, with its AI drafts and your reply.</div>
          <ReplyPanel post={kept.post} start={kept.start} onStatus={setPostStatus} />
        </div>
      ) : <>
      <div className="mt-4 flex flex-wrap items-center gap-2">
        <Button icon={<Sparkles className="size-4" />} busy={saving} disabled={!aiReady || !currentProject || saving} title={aiReady && currentProject ? `Draft a reply (keeps this post in the ${currentProject.name} Discovery)` : notReady} onClick={() => keep('suggest')} data-quick-suggest>Suggest a reply</Button>
        <Button variant="secondary" icon={<Lightbulb className="size-4" />} disabled={!aiReady || !currentProject || saving} title={aiReady && currentProject ? 'Why this post fits the project' : notReady} onClick={() => keep('why')} data-quick-why>Why this post?</Button>
        {currentProject && <span className="text-[12px] text-zinc-500">for {currentProject.name}</span>}
      </div>
      <div className="mt-3 flex items-start gap-2">
        <Textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="Write a reply…" />
        <Button onClick={copyOpen} disabled={!text.trim() || (limit !== undefined && text.length > limit)} title={`Copy the reply and open the post on ${PLATFORM_LABEL[post.platform]} to paste it`} icon={<ClipboardCopy className="size-4" />} data-quick-copy-open>Copy &amp; open</Button>
      </div>
      <div className="mt-2 flex items-center gap-3 text-[12px]">
        {limit !== undefined && <span className={cx('text-zinc-400', text.length > limit && 'text-red-500')}>{text.length}/{limit}</span>}
        {status && <span className={status.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}><MessageSquare className="mr-1 inline size-3.5" />{status.text}</span>}
      </div>
      </>}
    </Card>
  )
}
