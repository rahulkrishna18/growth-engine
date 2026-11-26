// News for the current project (T05): the news topics it follows (suggested
// by AI, edited here), stories from Google News ranked for the project, and
// "Draft a post" into Compose. Nothing is fetched unless Refresh is clicked.
import { useEffect, useState } from 'react'
import { ChevronDown, ExternalLink, Newspaper, Plus, RefreshCw, Sparkles, X } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type NewsDraft, type NewsItem, type NewsState, type Platform } from '@shared/types'
import { Badge, Button, Card, EmptyState, Input, Notice, PageHeader, Select, cx } from '../components/ui'
import { timeAgo } from '../lib/format'
import { useStore } from '../lib/store'

const MAX_TOPICS = 5

// visible: screens stay mounted, so nothing loads (and no topics are suggested) until News is open.
export function News({ visible, onDraft, onOpenProjects }: { visible: boolean; onDraft(draft: NewsDraft): void; onOpenProjects(): void }) {
  const { currentProject, ai } = useStore()
  const [news, setNews] = useState<NewsState | null>(null)
  const [topic, setTopic] = useState('')
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn' | 'bad'; text: string } | null>(null)
  const [showLess, setShowLess] = useState(false)
  const projectId = currentProject?.id || ''
  const aiReady = !!ai?.configured

  // On opening News for a project: its news; the first time, five topics suggested by AI.
  useEffect(() => { setNews(null); setMessage(null); setShowLess(false) }, [projectId])
  useEffect(() => {
    if (!projectId || !visible) return
    let live = true
    window.jsd.news.state(projectId).then(async (r) => {
      if (!live || !r.ok) return
      setNews(r.value)
      if (!r.value.topics.length && aiReady) {
        setBusy('suggest')
        const s = await window.jsd.news.suggestTopics(projectId)
        if (live) { setBusy(''); if (s.ok) setNews(s.value); else setMessage({ tone: 'bad', text: s.error }) }
      }
    })
    return () => { live = false }
  }, [projectId, aiReady, visible])

  if (!currentProject) {
    return (
      <div>
        <PageHeader title="News" subtitle="Recent news for your project, ready to turn into posts." />
        <EmptyState icon={<Newspaper className="size-6" />} title="Create a project to start">
          The news follows a project's topics. <button className="text-indigo-600 hover:underline" onClick={onOpenProjects}>Create one</button>.
        </EmptyState>
      </div>
    )
  }

  const run = async <T,>(what: string, call: () => Promise<{ ok: true; value: T } | { ok: false; error: string }>, then: (v: T) => void): Promise<void> => {
    setBusy(what); setMessage(null)
    const r = await call()
    setBusy('')
    if (r.ok) then(r.value); else setMessage({ tone: 'bad', text: r.error })
  }
  const topics = news?.topics || []
  const saveTopics = (next: string[]): Promise<void> => run('topics', () => window.jsd.news.setTopics(projectId, next), setNews)
  const addTopic = (): void => { const t = topic.trim(); if (t && topics.length < MAX_TOPICS) { setTopic(''); void saveTopics([...topics, t]) } }
  const refresh = (): Promise<void> => run('refresh', () => window.jsd.news.refresh(projectId), (r) => {
    setNews(r)
    const failed = r.failedTopics.length ? ` Google News did not answer for ${r.failedTopics.join(', ')}; try again in a few minutes.` : ''
    const empty = r.emptyTopics.length ? ` No news this week for ${r.emptyTopics.join(', ')}: use a broader topic, as news headlines would say it (Suggest again gives such topics).` : ''
    setMessage(r.reused
      ? { tone: 'ok', text: 'Fetched less than 30 minutes ago, so nothing new was fetched.' }
      : { tone: failed || empty ? 'warn' : 'ok', text: `${r.added} new ${r.added === 1 ? 'story' : 'stories'}${r.ranked ? `, ${r.ranked} ranked for ${currentProject.name}` : ''}.${failed}${empty}` })
  })
  const main = (news?.items || []).filter((i) => i.relevance !== null && i.relevance >= (news?.minRelevance ?? 40))
  const less = (news?.items || []).filter((i) => !main.includes(i))

  return (
    <div>
      <PageHeader title="News" subtitle={`Recent news for ${currentProject.name} from Google News, ranked by how much it matters to your audience. Turn a story into a post, then publish it yourself.`}
        actions={<Button icon={<RefreshCw className="size-4" />} busy={busy === 'refresh'} disabled={!!busy || !topics.length} onClick={refresh} title={topics.length ? 'Fetch the last 7 days of news for these topics' : 'Add a news topic first'} data-news-refresh>Refresh news</Button>} />

      <Card className="mb-5" data-news-topics>
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-[14px] font-semibold">News topics</h2>
            <p className="text-[12.5px] text-zinc-500">What to follow in the news: the industry, major players, trends and your audience's world. Up to {MAX_TOPICS}.</p>
          </div>
          <Button variant="ghost" icon={<Sparkles className="size-4" />} busy={busy === 'suggest'} disabled={!!busy || !aiReady} title={aiReady ? 'Ask AI for five topics from the project (replaces these)' : 'AI is not set up'} onClick={() => run('suggest', () => window.jsd.news.suggestTopics(projectId), setNews)} data-news-suggest>{topics.length ? 'Suggest again' : 'Suggest topics'}</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {topics.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-full bg-zinc-100 py-1 pl-3 pr-1.5 text-[12.5px] dark:bg-zinc-800" data-news-topic={t}>
              {t}
              <button type="button" disabled={!!busy} onClick={() => saveTopics(topics.filter((x) => x !== t))} className="rounded-full p-0.5 text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200" aria-label={`Remove ${t}`} data-news-topic-remove={t}><X className="size-3.5" /></button>
            </span>
          ))}
          {busy === 'suggest' && !topics.length && <span className="text-[12.5px] text-zinc-500">Suggesting topics…</span>}
          {topics.length < MAX_TOPICS && (
            <form className="flex items-center gap-1.5" onSubmit={(e) => { e.preventDefault(); addTopic() }}>
              <Input value={topic} onChange={(e) => setTopic(e.target.value)} placeholder="Add a topic" maxLength={60} className="w-44" disabled={!!busy} data-news-topic-input />
              <Button variant="secondary" type="submit" icon={<Plus className="size-4" />} disabled={!topic.trim() || !!busy} data-news-topic-add>Add</Button>
            </form>
          )}
        </div>
      </Card>

      {message && <div className="mb-4" data-news-message><Notice tone={message.tone}>{message.text}</Notice></div>}
      {busy === 'refresh' && <div className="mb-4"><Notice tone="busy">Reading Google News for {topics.length} {topics.length === 1 ? 'topic' : 'topics'}, then ranking the stories for {currentProject.name}…</Notice></div>}

      {news && !news.items.length && busy !== 'refresh' && (
        <EmptyState icon={<Newspaper className="size-6" />} title={news.refreshedAt ? 'No new stories' : 'No news yet'}>
          {news.refreshedAt ? 'Nothing new for these topics in the last 7 days. Try other topics.' : 'Check the topics above, then click Refresh news.'}
        </EmptyState>
      )}
      {main.length > 0 && <div className="grid gap-3" data-news-list>{main.map((i) => <NewsCard key={i.id} item={i} onDraft={onDraft} onChange={setNews} onError={(text) => setMessage({ tone: 'bad', text })} />)}</div>}
      {less.length > 0 && (
        <div className="mt-5">
          <button onClick={() => setShowLess(!showLess)} className="flex items-center gap-1.5 text-[13px] font-medium text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200" data-news-less-toggle>
            <ChevronDown className={cx('size-4 transition', !showLess && '-rotate-90')} />Less relevant ({less.length})
          </button>
          {showLess && <div className="mt-3 grid gap-3" data-news-less>{less.map((i) => <NewsCard key={i.id} item={i} onDraft={onDraft} onChange={setNews} onError={(text) => setMessage({ tone: 'bad', text })} />)}</div>}
        </div>
      )}
      {news?.refreshedAt && <p className="mt-4 text-[12px] text-zinc-500">Last fetched {timeAgo(news.refreshedAt)}. Stories from the last 7 days; a story you dismiss does not come back.</p>}
    </div>
  )
}

function NewsCard({ item, onDraft, onChange, onError }: { item: NewsItem; onDraft(d: NewsDraft): void; onChange(s: NewsState): void; onError(text: string): void }) {
  const { ai } = useStore()
  const [platform, setPlatform] = useState<Platform>('linkedin')
  const [busy, setBusy] = useState('')
  const draft = async (): Promise<void> => {
    setBusy('draft')
    const r = await window.jsd.news.draft(item.id, platform)
    setBusy('')
    if (r.ok) onDraft(r.value); else onError(r.error)
  }
  const dismiss = async (): Promise<void> => {
    setBusy('dismiss')
    const r = await window.jsd.news.dismiss(item.id)
    setBusy('')
    if (r.ok) onChange(r.value); else onError(r.error)
  }
  return (
    <Card data-news-item={item.id}>
      <div className="mb-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px] text-zinc-500">
        <span className="font-medium text-zinc-700 dark:text-zinc-300">{item.outlet || 'News'}</span>
        {item.publishedAt && <span>{timeAgo(item.publishedAt)}</span>}
        {item.coverage > 1 && <Badge tone="neutral" icon={false}>covered by {item.coverage} outlets</Badge>}
        {item.relevance !== null ? <Badge tone={item.relevance >= 70 ? 'ok' : item.relevance >= 40 ? 'warn' : 'neutral'} icon={false}>{item.relevance}/100</Badge> : <span>not ranked</span>}
        {item.status === 'drafted' && <Badge tone="ok" icon={false}>post drafted</Badge>}
        <span className="text-zinc-400">· {item.topic}</span>
      </div>
      <button onClick={() => window.jsd.system.openExternal(item.link)} className="group text-left text-[14.5px] font-semibold hover:text-indigo-600" title="Open the article" data-news-title>
        {item.title} <ExternalLink className="inline size-3.5 text-zinc-400 group-hover:text-indigo-600" />
      </button>
      {item.why && <p className="mt-1.5 text-[13px] text-zinc-600 dark:text-zinc-400" data-news-why><b className="font-medium text-zinc-700 dark:text-zinc-300">Why it matters:</b> {item.why}</p>}
      {item.angle && <p className="mt-1 text-[13px] text-zinc-600 dark:text-zinc-400" data-news-angle><b className="font-medium text-zinc-700 dark:text-zinc-300">Post angle:</b> {item.angle}</p>}
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Select value={platform} onChange={(e) => setPlatform(e.target.value as Platform)} className="w-36" disabled={!!busy} data-news-platform>
          {PLATFORMS.map((p) => <option key={p} value={p}>{PLATFORM_LABEL[p]}</option>)}
        </Select>
        <Button icon={<Sparkles className="size-4" />} busy={busy === 'draft'} disabled={!!busy || !ai?.configured} title={ai?.configured ? 'Draft a post about this story in Compose' : 'AI is not set up'} onClick={draft} data-news-draft>Draft a post</Button>
        <Button variant="ghost" icon={<X className="size-4" />} busy={busy === 'dismiss'} disabled={!!busy} onClick={dismiss} data-news-dismiss>Dismiss</Button>
      </div>
    </Card>
  )
}
