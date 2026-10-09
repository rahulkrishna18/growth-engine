import { useEffect, useState } from 'react'
import { ExternalLink, Globe, Pencil, Send, Trash2 } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type Platform } from '@shared/types'
import { AiDraftPanel } from '../components/AiDraftPanel'
import { RedditPostCard } from '../components/RedditPostCard'
import { Badge, Button, Card, Field, Input, Notice, PageHeader, PlatformMark, Segmented, Select, Textarea } from '../components/ui'
import { outcomeError } from '../lib/format'
import { useStore } from '../lib/store'

const X_LIMIT = 280

export function Compose() {
  const [platform, setPlatform] = useState<Platform>('linkedin')
  const { accounts, projects, currentProject } = useStore()
  // Posts count towards a project (reports); defaults to the current one.
  const [projectId, setProjectId] = useState<string>('')
  useEffect(() => { setProjectId(currentProject?.id || '') }, [currentProject?.id])
  return (
    <div>
      <PageHeader title="Compose" subtitle="Publish from your accounts. LinkedIn and X are published by the app; Reddit posts by you, in Chrome." />
      <div className="mb-5 flex items-center justify-between">
        <Segmented value={platform} onChange={setPlatform}
          options={PLATFORMS.map((p) => ({ value: p, label: <><PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}</> }))} />
        {platform !== 'reddit' && accounts[platform].state !== 'connected' && <Badge tone="warn">{PLATFORM_LABEL[platform]} is not connected</Badge>}
      </div>
      <div className="mb-5 flex items-center gap-3">
        <span className="text-[12px] font-medium text-zinc-600 dark:text-zinc-400">For project</span>
        <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-64" data-compose-project>
          <option value="">No project</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      <div hidden={platform !== 'linkedin'}><AutomatedComposer platform="linkedin" projectId={projectId} /></div>
      <div hidden={platform !== 'x'}><AutomatedComposer platform="x" projectId={projectId} /></div>
      <div hidden={platform !== 'reddit'}><RedditComposer projectId={projectId} /></div>
    </div>
  )
}

interface Published { url: string; text: string }

function AutomatedComposer({ platform, projectId }: { platform: 'linkedin' | 'x'; projectId: string }) {
  const [text, setText] = useState('')
  const [draftId, setDraftId] = useState('') // the AI draft the text started from, if any
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [published, setPublished] = useState<Published | null>(null)
  const [editing, setEditing] = useState<string | null>(null)
  const label = PLATFORM_LABEL[platform]
  const over = platform === 'x' && text.length > X_LIMIT

  const publish = async () => {
    const body = text.trim()
    if (!body || !await window.jsd.system.confirm(`Publish this post publicly on ${label} from your account?`, body)) return
    setBusy('publish'); setError('')
    const r = await window.jsd.jobs.run<{ url: string }>({ kind: 'publish', platform, projectId: projectId || undefined, label: `Publish on ${label}: ${body.slice(0, 50)}`, args: { text: body, ...(draftId ? { suggestionId: draftId } : {}) } })
    setBusy('')
    if (r.ok) { setPublished({ url: r.value.url, text: body }); setText('') } else setError(outcomeError(r))
  }
  const remove = async () => {
    if (!published || !await window.jsd.system.confirm(`Delete this post from ${label}?`, published.text)) return
    setBusy('delete'); setError('')
    const r = await window.jsd.jobs.run({ kind: 'deletePost', platform, projectId: projectId || undefined, label: `Delete ${label} post`, args: { url: published.url, expected: published.text } })
    setBusy('')
    if (r.ok) setPublished(null); else setError(outcomeError(r))
  }
  const saveEdit = async () => {
    if (!published || editing === null) return
    setBusy('edit'); setError('')
    const r = await window.jsd.jobs.run({ kind: 'editPost', platform, projectId: projectId || undefined, label: 'Edit LinkedIn post', args: { url: published.url, oldText: published.text, newText: editing.trim() } })
    setBusy('')
    if (r.ok) { setPublished({ ...published, text: editing.trim() }); setEditing(null) } else setError(outcomeError(r))
  }

  return (
    <div className="grid gap-5">
      <AiDraftPanel platform={platform} projectId={projectId} onDraft={(d) => { setText(d.body); setDraftId(d.id) }} />
      <Card>
        <Field label="Post" hint={platform === 'x' ? <span className={over ? 'text-red-500' : ''}>{text.length}/{X_LIMIT}</span> : `${text.length} characters`}>
          <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={`What do you want to share on ${label}?`} data-compose-text={platform} />
        </Field>
        <div className="mt-4 flex justify-end">
          <Button onClick={publish} busy={busy === 'publish'} disabled={!text.trim() || over} icon={<Send className="size-4" />}>Publish on {label}</Button>
        </div>
      </Card>
      {error && <Notice tone="bad">{error}</Notice>}
      {published && (
        <Card>
          <div className="flex items-center gap-2"><Badge tone="ok">Published and verified</Badge></div>
          {editing === null
            ? <p className="selectable mt-3 whitespace-pre-wrap text-[13px] text-zinc-700 dark:text-zinc-300">{published.text}</p>
            : <Textarea className="mt-3" rows={5} value={editing} onChange={(e) => setEditing(e.target.value)} />}
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" icon={<ExternalLink className="size-4" />} onClick={() => window.jsd.system.openExternal(published.url)}>Open</Button>
            {platform === 'linkedin' && (editing === null
              ? <Button variant="secondary" icon={<Pencil className="size-4" />} onClick={() => setEditing(published.text)}>Edit</Button>
              : <><Button busy={busy === 'edit'} onClick={saveEdit} disabled={!editing.trim()}>Save changes</Button><Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button></>)}
            <Button variant="danger" icon={<Trash2 className="size-4" />} busy={busy === 'delete'} onClick={remove}>Delete</Button>
          </div>
        </Card>
      )}
    </div>
  )
}

function RedditComposer({ projectId }: { projectId: string }) {
  const { reddit } = useStore()
  const [subreddit, setSubreddit] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [flair, setFlair] = useState('')
  const [draftId, setDraftId] = useState('') // the AI draft the post started from, if any
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const open = reddit.find((p) => p.status === 'draft_open')
  const recent = reddit.filter((p) => p !== open).slice(0, 5)

  const openDraft = async () => {
    setBusy(true); setError('')
    const r = await window.jsd.reddit.openDraft({ subreddit, title, text, flair, projectId: projectId || undefined, aiSuggestionId: draftId || undefined })
    setBusy(false)
    if (!r.ok) setError(r.error)
  }

  return (
    <div className="grid gap-5">
      <AiDraftPanel platform="reddit" projectId={projectId} onDraft={(d) => { setTitle(d.title); setText(d.body); setDraftId(d.id) }} />
      <Card>
        <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
          <Field label="Subreddit"><div className="flex items-center gap-1.5"><span className="text-zinc-400">r/</span><Input value={subreddit} onChange={(e) => setSubreddit(e.target.value.replace(/^\/?r\//i, ''))} placeholder="subreddit" data-reddit-subreddit /></div></Field>
          <Field label="Flair" hint="optional · you choose it in Reddit"><Input value={flair} onChange={(e) => setFlair(e.target.value)} /></Field>
        </div>
        <Field label="Title" hint={`${title.length}/300`} className="mt-4"><Input value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} data-reddit-title /></Field>
        <Field label="Body" hint="optional" className="mt-4"><Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} data-reddit-body /></Field>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="flex-1 text-[12.5px] text-zinc-500">
            Reddit removes posts made by automated browsers, so the draft opens in Google Chrome and you click <b>Post</b> there.
            The app then confirms with Reddit whether it is live.
          </p>
          <Button onClick={openDraft} busy={busy} disabled={!!open || !subreddit.trim() || !title.trim()} icon={<Globe className="size-4" />} data-reddit-open>Open draft in Chrome</Button>
        </div>
      </Card>
      {error && <Notice tone="bad">{error}</Notice>}
      {open && <RedditPostCard post={open} />}
      {recent.length > 0 && (
        <div>
          <h2 className="mb-3 text-[13px] font-semibold text-zinc-500">Recent Reddit posts</h2>
          <div className="grid gap-3">{recent.map((p) => <RedditPostCard key={p.id} post={p} compact />)}</div>
        </div>
      )}
    </div>
  )
}
