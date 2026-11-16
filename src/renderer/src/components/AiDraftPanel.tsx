// "Draft with AI" for Compose: a brief in, an editable draft out, with the
// claims to check before publishing. Nothing is published from here.
import { useEffect, useState } from 'react'
import { ChevronDown, Sparkles } from 'lucide-react'
import type { Platform, PostDraft, PostDraftRequest, PromotionRequest } from '@shared/types'
import { useStore } from '../lib/store'
import { Button, Card, Field, Input, Notice, Select, Textarea, cx } from './ui'

// incoming: a draft made elsewhere (News), shown with its notes and claims to check.
export function AiDraftPanel({ platform, projectId, onDraft, incoming }: { platform: Platform; projectId: string; onDraft(draft: PostDraft): void; incoming?: PostDraft | null }) {
  const { ai, auth } = useStore()
  const [open, setOpen] = useState(false)
  const [brief, setBrief] = useState('')
  const [keyPoints, setKeyPoints] = useState('')
  const [link, setLink] = useState('')
  const [promotion, setPromotion] = useState<PromotionRequest>('auto')
  const [length, setLength] = useState<PostDraftRequest['length']>(platform === 'x' ? 'short' : 'medium')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [last, setLast] = useState<PostDraft | null>(null)
  const ready = !!ai?.configured
  useEffect(() => { if (incoming) { setLast(incoming); setOpen(true) } }, [incoming?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const draft = async () => {
    setBusy(true); setError('')
    const r = await window.jsd.ai.draftPost({ projectId: projectId || undefined, platform, brief, keyPoints, link, promotion, length })
    setBusy(false)
    if (r.ok) { setLast(r.value); onDraft(r.value) } else setError(r.error)
  }

  return (
    <Card className="mb-4 p-0">
      <button onClick={() => setOpen(!open)} className="flex w-full items-center gap-2 px-5 py-3 text-left text-[13px] font-medium" data-ai-draft-toggle>
        <Sparkles className="size-4 text-indigo-500" /> Draft with AI
        <span className="text-[12px] font-normal text-zinc-500">{projectId ? 'uses the project’s facts and brand rules' : 'choose a project above for its facts and brand rules'}</span>
        <ChevronDown className={cx('ml-auto size-4 text-zinc-400 transition', !open && '-rotate-90')} />
      </button>
      {open && (
        <div className="grid gap-3 border-t border-zinc-100 px-5 py-4 dark:border-zinc-800" data-ai-draft-panel>
          {!ready && <Notice tone="warn">{auth?.user?.role === 'admin' ? 'Add the AI key in Settings → AI first.' : 'AI is not set up yet; ask an administrator.'}</Notice>}
          <Field label="What should the post be about?"><Textarea rows={2} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="e.g. Why fixing the knowledge base comes before buying more support tools" data-ai-brief /></Field>
          <div className="grid gap-3 md:grid-cols-2">
            <Field label="Points to include" hint="optional"><Textarea rows={2} value={keyPoints} onChange={(e) => setKeyPoints(e.target.value)} /></Field>
            <Field label="Link to include" hint="optional"><Input value={link} onChange={(e) => setLink(e.target.value)} placeholder="https://" /></Field>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <Field label="Mention of the project" className="w-48"><Select value={promotion} onChange={(e) => setPromotion(e.target.value as PromotionRequest)}>
              <option value="auto">Let AI decide</option><option value="none">No mention</option><option value="subtle">Subtle mention</option><option value="promotional">Present it directly</option></Select></Field>
            {platform !== 'x' && <Field label="Length" className="w-36"><Select value={length} onChange={(e) => setLength(e.target.value as PostDraftRequest['length'])}>
              <option value="short">Short</option><option value="medium">Medium</option><option value="long">Long</option></Select></Field>}
            <Button icon={<Sparkles className="size-4" />} busy={busy} disabled={!ready || !brief.trim()} onClick={draft} className="ml-auto" data-ai-draft>Draft it</Button>
          </div>
          {error && <Notice tone="bad">{error}</Notice>}
          {last && (
            <div className="rounded-lg bg-zinc-50 px-3 py-2.5 text-[12.5px] text-zinc-600 dark:bg-zinc-950 dark:text-zinc-400" data-ai-draft-notes>
              <p>The draft is in the editor below; edit it before publishing. {last.why}</p>
              {last.copyWarning && <p className="mt-2 rounded-md bg-amber-50 px-2 py-1.5 text-amber-800 dark:bg-amber-950 dark:text-amber-300" data-ai-draft-copy>{last.copyWarning}</p>}
              {last.claimsToCheck.length > 0 && (
                <div className="mt-2">
                  <p className="font-medium text-amber-700 dark:text-amber-400">Check these before publishing:</p>
                  <ul className="mt-1 list-disc pl-5">{last.claimsToCheck.map((c, i) => <li key={i}>{c}</li>)}</ul>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </Card>
  )
}
