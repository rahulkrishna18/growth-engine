import { useEffect, useState } from 'react'
import { Check, ClipboardCopy, ExternalLink } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type NewsDraft, type Platform, type WriteLimitState } from '@shared/types'
import { AiDraftPanel } from '../components/AiDraftPanel'
import { RedditPostCard } from '../components/RedditPostCard'
import { StyleRefreshReminder } from '../components/StyleRefreshReminder'
import { Badge, Button, Card, Field, Input, Notice, PageHeader, PlatformMark, Segmented, Select, Textarea } from '../components/ui'
import { blockedText, leftText, limitOf } from '../lib/limits'
import { useStore } from '../lib/store'

const X_LIMIT = 280

// incoming: a post drafted on the News screen (its platform and project are chosen here).
export function Compose({ incoming }: { incoming?: NewsDraft | null }) {
  const [platform, setPlatform] = useState<Platform>('linkedin')
  const { projects, currentProject } = useStore()
  // Posts count towards a project (reports); defaults to the current one.
  const [projectId, setProjectId] = useState<string>('')
  useEffect(() => { setProjectId(currentProject?.id || '') }, [currentProject?.id])
  useEffect(() => { if (incoming) { setPlatform(incoming.platform); setProjectId(incoming.projectId) } }, [incoming?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  const forThis = (p: Platform): NewsDraft | null => (incoming && incoming.platform === p ? incoming : null)
  return (
    <div>
      <PageHeader title="Compose" subtitle="Write posts here, then publish them yourself: LinkedIn, X and Reddit open with your post copied (Copy & open)." />
      <StyleRefreshReminder platforms={[platform]} />
      <div className="mb-5 flex items-center justify-between">
        <Segmented value={platform} onChange={setPlatform}
          options={PLATFORMS.map((p) => ({ value: p, label: <><PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}</> }))} />
      </div>
      <div className="mb-5 flex items-center gap-3">
        <span className="text-[12px] font-medium text-zinc-600 dark:text-zinc-400">For project</span>
        <Select value={projectId} onChange={(e) => setProjectId(e.target.value)} className="w-64" data-compose-project>
          <option value="">No project</option>
          {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
        </Select>
      </div>
      <div hidden={platform !== 'linkedin'}><CopyOpenComposer platform="linkedin" projectId={projectId} incoming={forThis('linkedin')} /></div>
      <div hidden={platform !== 'x'}><CopyOpenComposer platform="x" projectId={projectId} incoming={forThis('x')} /></div>
      <div hidden={platform !== 'reddit'}><RedditComposer projectId={projectId} incoming={forThis('reddit')} /></div>
    </div>
  )
}

// Posts left today on this platform, or why the next one has to wait (Reddit drafts).
function PostLimitNote({ platform, state, blocked }: { platform: Platform; state: WriteLimitState | null; blocked: string | null }) {
  if (!state) return null
  return blocked
    ? <span className="text-[12px] text-amber-600 dark:text-amber-400" data-post-limit={platform}>{blocked}</span>
    : <span className="text-[12px] text-zinc-500" data-post-limit={platform}>{leftText(state, 'post')}</span>
}

// Where a new post is written on each site. X's post link takes the text
// (prefilled); LinkedIn's post box opens and the text is pasted from the clipboard.
const NEW_POST_URL: Record<'linkedin' | 'x', (text: string) => string> = {
  linkedin: () => 'https://www.linkedin.com/feed/?shareActive=true',
  x: (text) => `https://x.com/intent/post?text=${encodeURIComponent(text)}`,
}

// LinkedIn and X: nothing is published by the app. "Copy & open" copies the
// post and opens the site's post box in the browser; the person publishes it
// there, then marks it posted here (with its link, if they want it in Analytics).
// The story a news draft is about, above the editor.
function FromNews({ draft }: { draft: NewsDraft }) {
  return (
    <div className="mb-4" data-compose-from-news>
      <Notice tone="neutral">From the news: <b>{draft.newsTitle}</b>{draft.newsOutlet ? ` (${draft.newsOutlet})` : ''}. Check the article before you publish; the claims to check are listed under Draft with AI.</Notice>
    </div>
  )
}

function CopyOpenComposer({ platform, projectId, incoming }: { platform: 'linkedin' | 'x'; projectId: string; incoming: NewsDraft | null }) {
  const [text, setText] = useState('')
  const [draftId, setDraftId] = useState('') // the AI draft the text started from, if any
  const [copied, setCopied] = useState('')   // the text copied and opened, until marked posted or not
  const [copiedAt, setCopiedAt] = useState(0)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [posted, setPosted] = useState<{ id: string; text: string; url: string | null } | null>(null)
  const [laterLink, setLaterLink] = useState('')   // "Add link" on the posted card
  const label = PLATFORM_LABEL[platform]
  const over = platform === 'x' && text.length > X_LIMIT
  const [from, setFrom] = useState<NewsDraft | null>(null)
  useEffect(() => { if (incoming) { setText(incoming.body); setDraftId(incoming.id); setFrom(incoming); setCopied(''); setPosted(null) } }, [incoming?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const copyOpen = async () => {
    const body = text.trim()
    if (!body) return
    await window.jsd.system.copy(body)
    await window.jsd.system.openExternal(NEW_POST_URL[platform](body))
    setCopied(body); setCopiedAt(Date.now()); setError(''); setPosted(null)
  }
  const markPosted = async () => {
    setBusy(true); setError('')
    const r = await window.jsd.compose.markPosted({ platform, text: copied, projectId: projectId || undefined, suggestionId: draftId || undefined, link: link.trim() || undefined, copiedAt: copiedAt || undefined })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setPosted({ id: r.value.id, text: copied, url: r.value.url }); setCopied(''); setLink(''); setText(''); setDraftId(''); setFrom(null); setLaterLink('')
  }

  return (
    <div className="grid gap-5">
      <AiDraftPanel platform={platform} projectId={projectId} incoming={incoming} onDraft={(d) => { setText(d.body); setDraftId(d.id); setFrom(null) }} />
      <Card>
        {from && <FromNews draft={from} />}
        <Field label="Post" hint={platform === 'x' ? <span className={over ? 'text-red-500' : ''}>{text.length}/{X_LIMIT}</span> : `${text.length} characters`}>
          <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={`What do you want to share on ${label}?`} data-compose-text={platform} />
        </Field>
        <div className="mt-4 flex flex-wrap items-center justify-end gap-3">
          <span className="text-[12px] text-zinc-500">{platform === 'x' ? 'Opens X with your post filled in.' : 'Opens LinkedIn\'s post box; paste your post there (⌘V or Ctrl+V).'}</span>
          <Button onClick={copyOpen} disabled={!text.trim() || over || busy} title={`Copy the post and open ${label} to publish it`} icon={<ClipboardCopy className="size-4" />} data-compose-copy-open={platform}>Copy &amp; open</Button>
        </div>
        {copied && (
          <div className="mt-3 grid gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-[12.5px] text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-200" data-compose-copied={platform}>
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">Copied{platform === 'linkedin' ? '. Paste it in the LinkedIn post box' : ' and filled in on X'}, check it and publish it there. Posted it?</span>
              <Button icon={<Check className="size-4" />} busy={busy} disabled={busy} onClick={markPosted} data-compose-mark-posted={platform}>Mark as posted</Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setCopied(''); setLink('') }} data-compose-not-posted={platform}>Not posted</Button>
            </div>
            <Input value={link} onChange={(e) => setLink(e.target.value)} disabled={busy} placeholder={`Link to your post (optional): shows it in Analytics. ${platform === 'linkedin' ? 'On LinkedIn: ··· → Copy link to post' : 'On X: Share → Copy link'}`} data-compose-link={platform} />
          </div>
        )}
      </Card>
      {error && <div data-compose-error={platform}><Notice tone="bad">{error}</Notice></div>}
      {posted && (
        <Card data-compose-posted={platform}>
          <div className="flex items-center gap-2"><Badge tone="ok">Marked as posted</Badge>{!posted.url && <span className="text-[12px] text-zinc-500">No link given: Analytics looks for it among your latest {label} posts on the next Check, or add the link now.</span>}</div>
          <p className="selectable mt-3 whitespace-pre-wrap text-[13px] text-zinc-700 dark:text-zinc-300">{posted.text}</p>
          {posted.url ? <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="secondary" icon={<ExternalLink className="size-4" />} onClick={() => window.jsd.system.openExternal(posted.url!)}>Open</Button>
          </div> : (
            <form className="mt-4 flex flex-wrap items-center gap-2" onSubmit={async (e) => {
              e.preventDefault(); setError('')
              const r = await window.jsd.compose.addLink(posted.id, laterLink)
              if (r.ok) { setPosted({ ...posted, url: r.value.url }); setLaterLink('') } else setError(r.error)
            }}>
              <Input value={laterLink} onChange={(e) => setLaterLink(e.target.value)} placeholder={platform === 'linkedin' ? 'Link to your post (··· → Copy link to post)' : 'Link to your post (Share → Copy link)'} className="min-w-[280px] flex-1" data-compose-later-link={platform} />
              <Button variant="secondary" type="submit" disabled={!laterLink.trim()} data-compose-add-link={platform}>Add link</Button>
              <Button variant="ghost" type="button" title="You marked it as posted but did not post it: take it back" onClick={async () => {
                if (!await window.jsd.system.confirm('Not posted after all?', 'The post is taken back: it no longer counts in Reports and Analytics. Its text goes back into the editor.')) return
                const r = await window.jsd.compose.unmarkPosted(posted.id)
                if (r.ok) { setText(posted.text); setPosted(null) } else setError(r.error)
              }} data-compose-not-posted-after-all={platform}>Not posted after all</Button>
            </form>
          )}
        </Card>
      )}
    </div>
  )
}

function RedditComposer({ projectId, incoming }: { projectId: string; incoming: NewsDraft | null }) {
  const { reddit, writeLimits } = useStore()
  const postLimit = limitOf(writeLimits, 'reddit', 'post')
  const blocked = blockedText(postLimit, 'reddit', 'post')
  const [subreddit, setSubreddit] = useState('')
  const [title, setTitle] = useState('')
  const [text, setText] = useState('')
  const [flair, setFlair] = useState('')
  const [draftId, setDraftId] = useState('') // the AI draft the post started from, if any
  const [error, setError] = useState('')
  const open = reddit.find((p) => p.status === 'draft_open')
  const recent = reddit.filter((p) => p !== open).slice(0, 5)
  const [from, setFrom] = useState<NewsDraft | null>(null)
  useEffect(() => { if (incoming) { setTitle(incoming.title); setText(incoming.body); setDraftId(incoming.id); setFrom(incoming) } }, [incoming?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Copy & open: copies the title and body and opens Reddit's post page in
  // the browser with them filled in; the person picks flair and posts there.
  // (Open draft in Chrome is switched off for now.)
  // Then "Mark as posted" records it (Reports, the daily count; with its link, Analytics).
  const [copied, setCopied] = useState(false)
  const [copiedAt, setCopiedAt] = useState(0)
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [marked, setMarked] = useState('')   // the notice after Mark as posted
  const copyOpen = async () => {
    const sub = subreddit.trim(), t = title.trim(), body = text.trim()
    await window.jsd.system.copy(body ? `${t}\n\n${body}` : t)
    await window.jsd.system.openExternal(`https://www.reddit.com/r/${encodeURIComponent(sub)}/submit?type=TEXT&title=${encodeURIComponent(t)}&text=${encodeURIComponent(body)}`)
    setCopied(true); setCopiedAt(Date.now()); setError(''); setMarked('')
  }
  const markPosted = async () => {
    setBusy(true); setError('')
    const r = await window.jsd.reddit.markedByHand({ subreddit, title, text, flair, projectId: projectId || undefined, aiSuggestionId: draftId || undefined, link: link.trim() || undefined, copiedAt: copiedAt || undefined })
    setBusy(false)
    if (!r.ok) { setError(r.error); return }
    setMarked(r.value.thingId ? 'Marked as posted. It is under Recent Reddit posts and tracked in Analytics.' : 'Marked as posted. It is under Recent Reddit posts; paste its link there so Analytics can track it.')
    setCopied(false); setLink(''); setTitle(''); setText(''); setFlair(''); setDraftId(''); setFrom(null)
  }
  return (
    <div className="grid gap-5">
      <AiDraftPanel platform="reddit" projectId={projectId} incoming={incoming} onDraft={(d) => { setTitle(d.title); setText(d.body); setDraftId(d.id); setFrom(null) }} />
      <Card>
        {from && <FromNews draft={from} />}
        <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
          <Field label="Subreddit"><div className="flex items-center gap-1.5"><span className="text-zinc-400">r/</span><Input value={subreddit} onChange={(e) => setSubreddit(e.target.value.replace(/^\/?r\//i, ''))} placeholder="subreddit" data-reddit-subreddit /></div></Field>
          <Field label="Flair" hint="optional · you choose it in Reddit"><Input value={flair} onChange={(e) => setFlair(e.target.value)} /></Field>
        </div>
        <Field label="Title" hint={`${title.length}/300`} className="mt-4"><Input value={title} maxLength={300} onChange={(e) => setTitle(e.target.value)} data-reddit-title /></Field>
        <Field label="Body" hint="optional" className="mt-4"><Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} data-reddit-body /></Field>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <p className="flex-1 text-[12.5px] text-zinc-500">
            Copies the post and opens r/{subreddit.trim() || '…'} in your browser with the title and body filled in. Check it, choose flair and click <b>Post</b> there.
          </p>
          <PostLimitNote platform="reddit" state={postLimit} blocked={blocked} />
          <Button onClick={copyOpen} disabled={!subreddit.trim() || !title.trim() || !!blocked} title={blocked || 'Copy the post and open Reddit to publish it'} icon={<ClipboardCopy className="size-4" />} data-compose-copy-open="reddit">Copy &amp; open</Button>
        </div>
        {copied && (
          <div className="mt-3 grid gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2.5 text-[12.5px] text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-200" data-compose-copied="reddit">
            <div className="flex flex-wrap items-center gap-2">
              <span className="min-w-0 flex-1">Copied and opened Reddit with the title and body filled in. If a field is empty, paste it (⌘V or Ctrl+V). Publish it there. Posted it?</span>
              <Button icon={<Check className="size-4" />} busy={busy} disabled={busy} onClick={markPosted} data-compose-mark-posted="reddit">Mark as posted</Button>
              <Button variant="ghost" disabled={busy} onClick={() => { setCopied(false); setLink('') }} data-compose-not-posted="reddit">Not posted</Button>
            </div>
            <Input value={link} onChange={(e) => setLink(e.target.value)} disabled={busy} placeholder="Link to your post (optional): tracks it in Analytics. On Reddit: Share → Copy link" data-compose-link="reddit" />
          </div>
        )}
        {marked && <div className="mt-3" data-compose-posted="reddit"><Notice tone="ok">{marked}</Notice></div>}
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
