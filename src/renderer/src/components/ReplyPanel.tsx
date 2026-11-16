// The reply area of a post card: an AI suggestion (with "Why this post?",
// "Why this comment?", versions and new versions) or a reply written by
// hand. Nothing is posted by the app: "Copy & open" copies the text in the box
// and opens the post on its site, where the person pastes and posts it, then
// marks it replied here (so it is tracked in reports and analytics).
import { useEffect, useState } from 'react'
import { Ban, Check, ChevronDown, ChevronLeft, ChevronRight, ClipboardCopy, Lightbulb, MessageSquarePlus, RefreshCw, RotateCcw, Sparkles, TriangleAlert } from 'lucide-react'
import {
  ANGLES, ANGLE_LABEL, PLATFORM_LABEL, type Angle, type DiscoveredPost, type Platform, type PromotionRequest, type ReplySuggestion,
} from '@shared/types'
import { useStore } from '../lib/store'
import { Badge, Button, Input, Select, Textarea, cx } from './ui'

// Comment limits from browser.js (commentLengthLimit); X: its own 280 characters.
const COMMENT_LIMIT: Record<Platform, number> = { linkedin: 3000, reddit: 10000, x: 280 }
const PROMOTION_LABEL: Record<ReplySuggestion['promotionType'], { text: string; tone: 'neutral' | 'busy' | 'warn' }> = {
  non_promotional: { text: 'No mention', tone: 'neutral' },
  subtle_promotion: { text: 'Subtle mention', tone: 'busy' },
  promotional: { text: 'Recommends the project', tone: 'warn' },
}
const FIT_TONE = { strong: 'ok', moderate: 'busy', weak: 'warn' } as const

function Disclosure({ title, badge, open, onToggle, children, testId }: { title: string; badge?: React.ReactNode; open: boolean; onToggle(): void; children: React.ReactNode; testId: string }) {
  return (
    <div className="rounded-lg border border-zinc-200 bg-white dark:border-zinc-800 dark:bg-zinc-900">
      <button onClick={onToggle} className="flex w-full items-center gap-2 px-3 py-2 text-left text-[12.5px] font-medium" data-toggle={testId}>
        <ChevronDown className={cx('size-4 text-zinc-400 transition', !open && '-rotate-90')} />{title}{badge && <span className="ml-auto">{badge}</span>}
      </button>
      {open && <div className="selectable border-t border-zinc-100 px-3 py-2.5 text-[12.5px] leading-relaxed text-zinc-600 dark:border-zinc-800 dark:text-zinc-400" data-panel={testId}>{children}</div>}
    </div>
  )
}

function WhyPost({ s, open, onToggle }: { s: ReplySuggestion; open: boolean; onToggle(): void }) {
  return (
    <Disclosure title="Why this post?" testId="why-post" open={open} onToggle={onToggle}
      badge={<Badge tone={FIT_TONE[s.fitStrength]} icon={false}>{s.fitStrength === 'strong' ? 'Strong fit' : s.fitStrength === 'moderate' ? 'Moderate fit' : 'Weak fit'} · {s.relevanceScore}</Badge>}>
      <p>{s.whyPost}</p>
      {s.respondingTo && <p className="mt-1.5 italic">Responding to: “{s.respondingTo}”</p>}
      {s.summary && <p className="mt-1.5 text-zinc-500">In short: {s.summary}</p>}
    </Disclosure>
  )
}

// start: opened from Quick search's Suggest a reply / Why this post?, so that one runs straight away.
export function ReplyPanel({ post, start, onStatus, onReplied }: { post: DiscoveredPost; start?: 'suggest' | 'why'; onStatus(status: DiscoveredPost['status']): void; onReplied?(post: DiscoveredPost): void }) {
  const { ai, auth } = useStore()
  const aiReady = !!ai?.configured
  // Once a reply is posted the composer closes, so the same draft is not
  // posted twice; "Write another reply" opens an empty one. Drafts made
  // before the last posted reply are not put back in the box.
  const lastPostedAt = Math.max(0, ...post.myComments.filter((c) => c.status === 'posted').map((c) => c.at))
  const freshAi = post.ai && post.ai.createdAt > lastPostedAt ? post.ai : null
  const [composing, setComposing] = useState(!lastPostedAt)
  const [shown, setShown] = useState<ReplySuggestion | null>(freshAi)   // the version in the box
  const [versions, setVersions] = useState<ReplySuggestion[] | null>(null)
  const [text, setText] = useState(freshAi?.comment || '')
  const [busy, setBusy] = useState<'' | 'suggest' | 'regenerate' | 'mark'>('')
  const [copied, setCopied] = useState('')   // the text copied and opened, until marked replied or not
  const [copiedAt, setCopiedAt] = useState(0)
  const [commentLink, setCommentLink] = useState('')   // optional: the posted comment's own link
  const [error, setError] = useState('')
  const [result, setResult] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [whyPostOpen, setWhyPostOpen] = useState(false)
  const [whyCommentOpen, setWhyCommentOpen] = useState(false)
  const [promotion, setPromotion] = useState<PromotionRequest>(post.ai?.requestedPromotion || 'auto')
  const [angle, setAngle] = useState<Angle | 'auto'>('auto')

  // A newer suggestion arrived (here or from automatic suggestions): show it.
  useEffect(() => {
    if (freshAi && freshAi.id !== shown?.id && (!shown || freshAi.createdAt > shown.createdAt)) { setShown(freshAi); setText(freshAi.comment); setVersions(null) }
  }, [post.ai]) // eslint-disable-line react-hooks/exhaustive-deps
  // A reply was posted (here, or found on the next reload): close the composer.
  useEffect(() => { if (lastPostedAt) setComposing(false) }, [lastPostedAt])
  const writeAnother = (): void => { setComposing(true); setShown(null); setText(''); setVersions(null); setResult(null); setError(''); setCopied('') }

  const show = (s: ReplySuggestion): void => { setShown(s); setText(s.comment); setPromotion(s.requestedPromotion) }
  const suggest = async (openWhy: boolean) => {
    setBusy('suggest'); setError('')
    const r = await window.jsd.ai.suggest(post.id, promotion)
    setBusy('')
    if (r.ok) { show(r.value); setVersions(null); if (openWhy) setWhyPostOpen(true) } else setError(r.error)
  }
  // A draft is only made when the box is empty; a post kept earlier may already have one.
  useEffect(() => {
    if (start && aiReady && composing && !shown) suggest(start === 'why')
    else if (start === 'why') setWhyPostOpen(true)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps
  const regenerate = async () => {
    setBusy('regenerate'); setError('')
    const r = await window.jsd.ai.regenerate(post.id, { promotion, angle })
    setBusy('')
    if (r.ok) { show(r.value); setVersions(null); setAngle('auto') } else setError(r.error)
  }
  const step = async (delta: number) => {
    const list: ReplySuggestion[] = versions ?? (await window.jsd.ai.versions(post.id).then((r) => (r.ok ? r.value : [])))
    setVersions(list)
    const i = list.findIndex((v) => v.id === shown?.id)
    const next = list[i + delta]
    if (next) show(next)
  }
  const copyOpen = async () => {
    const comment = text.trim()
    const same = (a: string): string => a.replace(/\s+/g, ' ').trim()
    if (!comment) return
    if (post.myComments.some((c) => c.status === 'posted' && same(c.text) === same(comment))) {
      setResult({ tone: 'bad', text: 'You already posted this reply on this post.' }); return
    }
    await window.jsd.system.copy(comment)
    await window.jsd.system.openExternal(post.url)
    setCopied(comment); setCopiedAt(Date.now()); setResult(null)
  }
  const markReplied = async () => {
    setBusy('mark'); setResult(null)
    const r = await window.jsd.posts.markReplied(post.id, copied, shown?.id, commentLink.trim() || undefined, copiedAt || undefined)
    setBusy('')
    if (r.ok) { setResult({ tone: 'ok', text: 'Marked as replied.' }); setText(''); setCopied(''); setCommentLink(''); setComposing(false); onReplied?.(r.value) }
    else setResult({ tone: 'bad', text: r.error })
  }

  const limit = COMMENT_LIMIT[post.platform]
  const edited = !!shown && text.trim() !== shown.comment.trim()
  const notReady = auth?.user?.role === 'admin' ? 'Add the AI key in Settings → AI first.' : 'AI is not set up yet; ask an administrator.'
  const version = shown ? (versions ? versions.findIndex((v) => v.id === shown.id) + 1 : shown.version) : 0
  const count = versions ? versions.length : shown?.versions || 0

  return (
    <div className="border-t border-zinc-100 bg-zinc-50/60 px-5 py-4 dark:border-zinc-800 dark:bg-zinc-950/40" data-reply-panel>
      {post.myComments.length > 0 && (
        <ul className="mb-3 space-y-1.5">
          {post.myComments.map((c, i) => (
            <li key={i} className="flex gap-2 text-[12.5px]">
              <Badge tone={c.status === 'posted' ? 'ok' : 'bad'}>{c.status === 'posted' ? 'You replied' : 'Failed'}</Badge>
              <span className="selectable min-w-0 flex-1 [overflow-wrap:anywhere] text-zinc-600 dark:text-zinc-400">{c.text}</span>
              <span className="shrink-0 text-zinc-400">{c.edited === true ? 'edited AI draft' : c.edited === false ? 'AI draft' : ''}</span>
              {c.undoable && <button type="button" className="shrink-0 text-zinc-500 underline-offset-2 hover:text-zinc-800 hover:underline dark:hover:text-zinc-200" title="You marked it as posted but did not post it: take it back" onClick={async () => {
                if (!await window.jsd.system.confirm('Not posted after all?', 'The reply is taken back: it no longer counts in Reports and Analytics, and you can copy it again.')) return
                const r = await window.jsd.posts.unmarkReplied(c.id)
                if (r.ok) { setComposing(true); setText(c.text); setResult({ tone: 'ok', text: 'Taken back. Copy & open it again when you post it.' }) } else setResult({ tone: 'bad', text: r.error })
              }} data-not-posted-after-all>Not posted after all</button>}
            </li>
          ))}
        </ul>
      )}

      {!composing ? (
        <div className="grid gap-2" data-replied>
          {post.ai && <WhyPost s={post.ai} open={whyPostOpen} onToggle={() => setWhyPostOpen(!whyPostOpen)} />}
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="secondary" icon={<MessageSquarePlus className="size-4" />} onClick={writeAnother} data-write-another>Write another reply</Button>
            {result && <span className={result.tone === 'ok' ? 'text-[12px] text-emerald-600 dark:text-emerald-400' : 'text-[12px] text-red-600 dark:text-red-400'} data-reply-result>{result.text}</span>}
          </div>
        </div>
      ) : (<>
      {!shown ? (
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <Button icon={<Sparkles className="size-4" />} busy={busy === 'suggest'} disabled={!aiReady || !!busy} title={aiReady ? 'Draft a reply you can edit' : notReady} onClick={() => suggest(false)} data-ai-suggest>Suggest a reply</Button>
          <Button variant="secondary" icon={<Lightbulb className="size-4" />} disabled={!aiReady || !!busy} title={aiReady ? 'Why this post fits the project' : notReady} onClick={() => suggest(true)} data-ai-why>Why this post?</Button>
          <Select value={promotion} onChange={(e) => setPromotion(e.target.value as PromotionRequest)} className="w-44" title="How much the reply may mention the project">
            <option value="auto">Mention: let AI decide</option><option value="none">No mention</option><option value="subtle">Subtle mention</option><option value="promotional">Recommend if asked</option>
          </Select>
          {busy === 'suggest' && <span className="text-[12px] text-zinc-500">Reading the post…</span>}
        </div>
      ) : (
        <div className="mb-3 grid gap-2">
          <WhyPost s={shown} open={whyPostOpen} onToggle={() => setWhyPostOpen(!whyPostOpen)} />
          <div className="flex flex-wrap items-center gap-2 pt-1 text-[12px] text-zinc-500">
            <span className="inline-flex items-center gap-1 font-medium text-indigo-600 dark:text-indigo-400"><Sparkles className="size-3.5" />AI draft</span>
            <span className="inline-flex items-center gap-0.5" data-version>
              <button className="rounded p-0.5 hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800" disabled={version <= 1} onClick={() => step(-1)} title="Previous version"><ChevronLeft className="size-4" /></button>
              version {version} of {count}
              <button className="rounded p-0.5 hover:bg-zinc-200 disabled:opacity-30 dark:hover:bg-zinc-800" disabled={version >= count} onClick={() => step(1)} title="Next version"><ChevronRight className="size-4" /></button>
            </span>
            <Badge tone={PROMOTION_LABEL[shown.promotionType].tone} icon={false}>{PROMOTION_LABEL[shown.promotionType].text}</Badge>
            <Badge tone="neutral" icon={false}>{ANGLE_LABEL[shown.angle]}</Badge>
            {edited && <Badge tone="busy" icon={false}>Edited</Badge>}
            {edited && <button className="inline-flex items-center gap-1 hover:text-zinc-800 dark:hover:text-zinc-200" onClick={() => setText(shown.comment)} title="Put the AI draft back"><RotateCcw className="size-3.5" />Undo edits</button>}
          </div>
        </div>
      )}

      <div className="flex min-w-0 items-start gap-2">
        <Textarea rows={shown ? 4 : 2} value={text} onChange={(e) => setText(e.target.value)} placeholder={shown ? '' : 'Write a reply, or let AI suggest one…'} data-reply />
        <div className="flex flex-col gap-2">
          <Button onClick={copyOpen} disabled={!text.trim() || text.length > limit || !!busy} title={`Copy the reply and open the post on ${PLATFORM_LABEL[post.platform]} to paste it`} icon={<ClipboardCopy className="size-4" />} data-copy-open>Copy &amp; open</Button>
          {post.status === 'dismissed'
            ? <Button variant="ghost" icon={<RotateCcw className="size-4" />} onClick={() => onStatus('new')} data-restore>Restore</Button>
            : <Button variant="ghost" icon={<Ban className="size-4" />} onClick={() => onStatus('dismissed')} data-dismiss>Dismiss</Button>}
        </div>
      </div>
      <div className="mt-1.5 flex flex-wrap items-center gap-3 text-[12px]">
        <span className={cx('text-zinc-400', text.length > limit && 'text-red-500')} data-char-count>{text.length}/{limit}</span>
        {result && <span className={result.tone === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'} data-reply-result>{result.text}</span>}
        {error && <span className="text-red-600 dark:text-red-400" data-ai-error>{error}</span>}
      </div>
      {copied && (
        <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-2 text-[12.5px] text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950 dark:text-indigo-200" data-copied>
          <span className="min-w-0 flex-1">Copied. Paste it on {PLATFORM_LABEL[post.platform]} and post it there. Posted it?</span>
          <Button icon={<Check className="size-4" />} busy={busy === 'mark'} disabled={!!busy} onClick={markReplied} data-mark-replied>Mark as replied</Button>
          <Button variant="ghost" disabled={!!busy} onClick={() => { setCopied(''); setCommentLink('') }} data-not-posted>Not posted</Button>
          <Input value={commentLink} onChange={(e) => setCommentLink(e.target.value)} disabled={!!busy} placeholder={`Link to your comment (optional): tracks it exactly, even if you edit it on ${PLATFORM_LABEL[post.platform]}`} className="basis-full" data-comment-link />
        </div>
      )}

      {shown && (
        <div className="mt-3 grid gap-2">
          <Disclosure title="Why this comment?" testId="why-comment" open={whyCommentOpen} onToggle={() => setWhyCommentOpen(!whyCommentOpen)}
            badge={shown.watchOut ? <span className="inline-flex items-center gap-1 text-[11.5px] text-amber-600 dark:text-amber-400"><TriangleAlert className="size-3.5" />Read before posting</span> : undefined}>
            <p>{shown.whyComment}</p>
            {shown.watchOut && <p className="mt-1.5 rounded-md bg-amber-50 px-2 py-1.5 text-amber-800 dark:bg-amber-950 dark:text-amber-300" data-watch-out>{shown.watchOut}</p>}
          </Disclosure>
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[12px] text-zinc-500">New version:</span>
            <Select value={promotion} onChange={(e) => setPromotion(e.target.value as PromotionRequest)} className="w-44" title="How much it may mention the project" data-regen-promotion>
              <option value="auto">Mention: let AI decide</option><option value="none">No mention</option><option value="subtle">Subtle mention</option><option value="promotional">Recommend if asked</option>
            </Select>
            <Select value={angle} onChange={(e) => setAngle(e.target.value as Angle | 'auto')} className="w-40" title="The approach of the new version" data-regen-angle>
              <option value="auto">Next angle</option>
              {ANGLES.map((a) => <option key={a} value={a}>{ANGLE_LABEL[a]}</option>)}
            </Select>
            <Button variant="secondary" icon={<RefreshCw className="size-4" />} busy={busy === 'regenerate'} disabled={!aiReady || !!busy} onClick={regenerate} data-ai-regenerate>Regenerate</Button>
          </div>
        </div>
      )}
      </>)}
    </div>
  )
}
