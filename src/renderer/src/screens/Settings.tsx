import { useEffect, useRef, useState, type FormEvent } from 'react'
import { FolderOpen, KeyRound, PenLine, PlugZap, RefreshCw, Sparkles, Stethoscope, Trash2 } from 'lucide-react'
import { AI_MODELS, PLATFORMS, PLATFORM_LABEL, STYLE_MIN_SAMPLES, STYLE_READ_PER_KIND, STYLE_REFRESH_DAYS, type AiUsageWindow, type AnalyticsSettings, type Platform, type StyleProfileView, type SystemInfo } from '@shared/types'
import { ThemeSegmented } from '../components/ThemeControl'
import { Badge, Button, Card, Input, Notice, PageHeader, PlatformMark, Segmented, Select, Textarea, cx } from '../components/ui'
import { useStore } from '../lib/store'
import { keyStore, systemName } from '../lib/platform'
import { readMessage } from '@shared/style-messages'

interface Health { savedLoginCookie: boolean; session: string; search?: string; withFullText?: number; seconds: number }
interface Diagnosis { outcome: string; httpStatus?: number | null; finalUrl?: string; error?: string }

export function Settings() {
  const { logs, auth } = useStore()
  const isAdmin = auth?.user?.role === 'admin'
  const [info, setInfo] = useState<SystemInfo | null>(null)
  const [health, setHealth] = useState<Partial<Record<Platform, Health | string>>>({})
  const [diag, setDiag] = useState<Partial<Record<Platform, Diagnosis | string>>>({})
  const [busy, setBusy] = useState('')
  const logRef = useRef<HTMLPreElement>(null)
  useEffect(() => { window.jsd.system.info().then(setInfo) }, [])
  useEffect(() => { if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight }, [logs])

  const runAll = async (kind: 'healthCheck' | 'diagnostics') => {
    setBusy(kind)
    const set = (update: (prev: Record<string, unknown>) => Record<string, unknown>): void => {
      if (kind === 'healthCheck') setHealth((prev) => update(prev) as typeof prev)
      else setDiag((prev) => update(prev) as typeof prev)
    }
    set(() => ({}))
    await Promise.all(PLATFORMS.map(async (platform) => {
      const r = await window.jsd.jobs.run<Health & Diagnosis>({ kind, platform })
      set((prev) => ({ ...prev, [platform]: r.ok ? r.value : r.error }))
    }))
    setBusy('')
  }

  return (
    // One minmax(0, 1fr) column: a long log line scrolls inside its box instead of widening the page.
    <div className="grid grid-cols-1 gap-5">
      <PageHeader title="Settings" subtitle="Your account, AI, your writing style, appearance, app information, health checks and logs." />
      <AccountCard />
      <AiCard />
      <StyleCard />
      <AnalyticsCard isAdmin={isAdmin} />
      <Card className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-[14px] font-semibold">Appearance</h2>
          <p className="text-[12.5px] text-zinc-500">Follow {systemName}, or always use light or dark mode.</p>
        </div>
        <ThemeSegmented />
      </Card>

      <Card>
        <h2 className="mb-3 text-[14px] font-semibold">About</h2>
        <dl className="grid grid-cols-[160px_1fr] gap-y-2 text-[13px]">
          <dt className="text-zinc-500">Version</dt><dd>{info?.version} · Electron {info?.electron}</dd>
          <dt className="text-zinc-500">Browser for automation</dt><dd>The app's own Chromium, one separate session per platform</dd>
          <dt className="text-zinc-500">Google Chrome</dt><dd>{info ? (info.chrome.found ? <span className="selectable">{info.chrome.path} <Badge tone="ok">used for Reddit drafts</Badge></span> : <Badge tone="warn">not found: needed for Reddit posts</Badge>) : '…'}</dd>
          <dt className="text-zinc-500">Data folder</dt>
          <dd className="flex items-center gap-2"><span className="selectable truncate">{info?.dataDir}</span>{isAdmin && <Button variant="ghost" icon={<FolderOpen className="size-4" />} onClick={() => window.jsd.system.revealData()}>Show</Button>}</dd>
        </dl>
      </Card>

      <Card>
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-[14px] font-semibold">Health check</h2>
            <p className="text-[12.5px] text-zinc-500">For each platform: is the login saved, does the site accept it, does a small search work?</p>
          </div>
          <div className="flex gap-2">
            <Button variant="secondary" busy={busy === 'diagnostics'} disabled={!!busy} onClick={() => runAll('diagnostics')}>Site diagnostics</Button>
            <Button icon={<Stethoscope className="size-4" />} busy={busy === 'healthCheck'} disabled={!!busy} onClick={() => runAll('healthCheck')}>Run health check</Button>
          </div>
        </div>
        {(Object.keys(health).length > 0 || Object.keys(diag).length > 0) && (
          <table className="w-full text-left text-[12.5px]">
            <thead className="text-zinc-500"><tr><th className="py-1.5 font-medium">Platform</th><th className="font-medium">Session</th><th className="font-medium">Search</th><th className="font-medium">Site</th><th className="font-medium">Time</th></tr></thead>
            <tbody>
              {PLATFORMS.map((p) => {
                const h = health[p]; const d = diag[p]
                const hv = typeof h === 'object' ? h : null; const dv = typeof d === 'object' ? d : null
                return (
                  <tr key={p} className="border-t border-zinc-100 dark:border-zinc-800">
                    <td className="flex items-center gap-2 py-2"><PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}</td>
                    <td className={cx(hv?.session === 'works' ? 'text-emerald-600' : 'text-red-600')}>{hv ? hv.session : typeof h === 'string' ? h : '—'}</td>
                    <td>{hv?.search ?? '—'}{hv?.withFullText !== undefined ? ` (${hv.withFullText} with full text)` : ''}</td>
                    <td>{dv ? `${dv.outcome}${dv.httpStatus ? ` (HTTP ${dv.httpStatus})` : ''}` : typeof d === 'string' ? d : '—'}</td>
                    <td className="text-zinc-400">{hv ? `${hv.seconds}s` : ''}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        )}
      </Card>

      {isAdmin && <Card>
        <h2 className="mb-3 text-[14px] font-semibold">Log</h2>
        <pre ref={logRef} className="selectable max-h-80 overflow-auto rounded-lg bg-zinc-50 p-3 font-mono text-[11.5px] leading-relaxed text-zinc-600 dark:bg-zinc-950 dark:text-zinc-400" data-log>
          {logs.map((l) => `${new Date(l.at).toLocaleTimeString()} ${l.level === 'error' ? '⚠ ' : ''}${l.text}`).join('\n') || 'No log lines yet.'}
        </pre>
      </Card>}
    </div>
  )
}

// The signed-in person: who they are, and changing their own password.
function AccountCard() {
  const { auth } = useStore()
  const user = auth!.user!
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [repeat, setRepeat] = useState('')
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const change = async (e: FormEvent) => {
    e.preventDefault()
    if (next !== repeat) { setMessage({ tone: 'bad', text: 'The two new passwords are different.' }); return }
    const r = await window.jsd.auth.changePassword(current, next)
    setMessage(r.ok ? { tone: 'ok', text: 'Password changed.' } : { tone: 'bad', text: r.error })
    if (r.ok) { setCurrent(''); setNext(''); setRepeat('') }
  }
  return (
    <Card>
      <h2 className="mb-3 text-[14px] font-semibold">Your account</h2>
      <dl className="mb-4 grid grid-cols-[160px_1fr] gap-y-2 text-[13px]">
        <dt className="text-zinc-500">Name</dt><dd>{user.name}</dd>
        <dt className="text-zinc-500">Email</dt><dd className="selectable">{user.email}</dd>
        <dt className="text-zinc-500">Role</dt><dd>{user.role === 'admin' ? 'Administrator' : 'Member'}</dd>
      </dl>
      <form onSubmit={change} className="grid gap-3 md:grid-cols-3" data-change-password>
        <Input type="password" value={current} onChange={(e) => setCurrent(e.target.value)} placeholder="Current password" required />
        <Input type="password" value={next} onChange={(e) => setNext(e.target.value)} placeholder="New password (8+ characters)" required />
        <Input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} placeholder="Repeat new password" required />
        <div className="md:col-span-3 flex items-center gap-3">
          <Button type="submit" variant="secondary">Change password</Button>
          {message && <span className={message.tone === 'ok' ? 'text-[12.5px] text-emerald-600' : 'text-[12.5px] text-red-600'}>{message.text}</span>}
        </div>
      </form>
    </Card>
  )
}

// AI: status for everyone; key, model, test and usage for administrators.
// Analytics collection: on/off and how many checks per day (administrators).
function AnalyticsCard({ isAdmin }: { isAdmin: boolean }) {
  const [s, setS] = useState<AnalyticsSettings | null>(null)
  const [msg, setMsg] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  useEffect(() => { window.jsd.analytics.settings().then(setS).catch(() => setS(null)) }, [])
  if (!s) return null
  const save = async (): Promise<void> => {
    const r = await window.jsd.analytics.saveSettings(s)
    setMsg(r.ok ? { tone: 'ok', text: 'Saved.' } : { tone: 'bad', text: r.error })
    if (r.ok) setS(r.value)
  }
  const field = (key: 'linkedinPerDay' | 'xPerDay' | 'redditPerDay', label: string, unit: string) => (
    <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">{label}</span>
      <div className="flex items-center gap-2">
        <Input type="number" min={0} max={1000} value={s[key]} disabled={!isAdmin} onChange={(e) => setS({ ...s, [key]: Number(e.target.value) })} className="w-24" data-analytics-limit={key} />
        <span className="text-[12px] text-zinc-500">{unit} a day</span>
      </div>
    </label>
  )
  return (
    <Card data-analytics-settings>
      <h2 className="mb-1 text-[14px] font-semibold">Analytics</h2>
      <p className="mb-3 text-[12.5px] text-zinc-500">Likes, replies, reposts and views of your published posts and comments are read only when someone clicks Check on the Analytics screen (the posts and comments published on the chosen day), or Refresh now on one of them. Read-only; your own actions always go first, and each platform has a daily limit to stay gentle with your accounts.</p>
      <div className="flex flex-wrap gap-4">
        {field('linkedinPerDay', 'LinkedIn', 'posts')}
        {field('xPerDay', 'X', 'posts')}
        {field('redditPerDay', 'Reddit', 'posts')}
      </div>
      {isAdmin ? (
        <div className="mt-3 flex items-center gap-3"><Button variant="secondary" onClick={save} data-analytics-save>Save</Button>{msg && <span className={msg.tone === 'ok' ? 'text-[12px] text-emerald-600 dark:text-emerald-400' : 'text-[12px] text-red-600 dark:text-red-400'}>{msg.text}</span>}</div>
      ) : <p className="mt-3 text-[12px] text-zinc-500">An administrator can change these.</p>}
    </Card>
  )
}

function AiCard() {
  const { ai, reloadAi, auth } = useStore()
  const isAdmin = auth?.user?.role === 'admin'
  const [key, setKey] = useState('')
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [busy, setBusy] = useState('')
  const save = async (settings: { apiKey?: string | null; model?: string | null }, done: string) => {
    setBusy('save'); setMessage(null)
    const r = await window.jsd.ai.save(settings)
    setBusy('')
    if (r.ok) { setMessage({ tone: 'ok', text: done }); setKey(''); reloadAi() } else setMessage({ tone: 'bad', text: r.error })
  }
  const test = async () => {
    setBusy('test'); setMessage(null)
    const r = await window.jsd.ai.test()
    setBusy('')
    setMessage({ tone: r.ok ? 'ok' : 'bad', text: r.message })
  }
  const source = ai?.source === 'settings' ? `key saved here (…${ai.keyHint})` : ai?.source === 'env' ? 'key from the .env file (development)' : ai?.source === 'test' ? 'test mode (no AI service)' : 'no key yet'
  const usage = (label: string, u?: AiUsageWindow) => u && (
    <div className="rounded-lg bg-zinc-50 px-3 py-2 dark:bg-zinc-950">
      <div className="text-[11.5px] text-zinc-500">{label}</div>
      <div className="text-[13px]"><b className="tabular-nums">{u.calls}</b> requests{u.failures ? `, ${u.failures} failed` : ''}</div>
      <div className="text-[11.5px] tabular-nums text-zinc-500">{u.inputTokens.toLocaleString()} in · {u.outputTokens.toLocaleString()} out · {u.cacheReadTokens.toLocaleString()} from cache</div>
    </div>
  )
  return (
    <Card data-ai-settings>
      <div className="mb-3 flex items-center gap-2">
        <Sparkles className="size-4 text-indigo-500" /><h2 className="text-[14px] font-semibold">AI</h2>
        {ai && (ai.configured ? <Badge tone="ok">Ready</Badge> : <Badge tone="warn">Not set up</Badge>)}
      </div>
      <p className="text-[12.5px] text-zinc-500" data-ai-source>
        {ai ? <>Model: <b className="text-zinc-700 dark:text-zinc-300">{AI_MODELS.find((m) => m.id === ai.model)?.label || ai.model}</b> · {source}. </> : null}
        AI drafts replies and posts; nothing is published until you post it yourself.
      </p>
      {!isAdmin && !ai?.configured && <p className="mt-2 text-[12.5px] text-zinc-500">An administrator can set it up here.</p>}
      {isAdmin && (
        <div className="mt-4 grid gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <label className="block w-56"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Model</span>
              <Select value={ai?.source === 'test' ? '' : ai?.model || ''} disabled={ai?.source === 'test'} onChange={(e) => save({ model: e.target.value }, 'Model saved.')} data-ai-model>
                {ai?.source === 'test' && <option value="">Test mode</option>}
                {AI_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </Select>
            </label>
            <label className="block min-w-[260px] flex-1"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Anthropic API key {ai?.source === 'settings' && '(saved; enter a new one to replace it)'}</span>
              <Input type="password" value={key} onChange={(e) => setKey(e.target.value)} placeholder="sk-ant-…" autoComplete="off" data-ai-key />
            </label>
            <Button icon={<KeyRound className="size-4" />} busy={busy === 'save'} disabled={!key.trim()} onClick={() => save({ apiKey: key.trim() }, `Key saved, encrypted with ${keyStore}.`)} data-ai-save-key>Save key</Button>
            {ai?.source === 'settings' && <Button variant="ghost" onClick={() => save({ apiKey: null }, 'Key removed.')}>Remove key</Button>}
            <Button variant="secondary" icon={<PlugZap className="size-4" />} busy={busy === 'test'} onClick={test} data-ai-test>Test</Button>
          </div>
          {message && <div data-ai-message><Notice tone={message.tone}>{message.text}</Notice></div>}
          {ai?.usage && <div className="grid gap-3 sm:grid-cols-2">{usage('Last 24 hours', ai.usage.day)}{usage('Last 30 days', ai.usage.month)}</div>}
          <p className="text-[12px] text-zinc-500">Limits: 100 AI requests per person per hour, 800 for everyone per day. The key never reaches this window: requests are made by the app's main process.</p>
        </div>
      )}
    </Card>
  )
}

// Writing style (T07): how you write English on each platform, so AI drafts
// sound like you. Only the style is learned, never what you wrote; nothing is
// read from a platform unless you click Learn or Refresh.
function StyleCard() {
  const { ai, accounts } = useStore()
  const [platform, setPlatform] = useState<Platform>('linkedin')
  const [view, setView] = useState<StyleProfileView | null>(null)
  const [pasted, setPasted] = useState('')
  const [description, setDescription] = useState('')
  const [busy, setBusy] = useState('')
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn' | 'bad'; text: string } | null>(null)
  const show = (v: StyleProfileView | null): void => { setView(v); setDescription(v?.description || '') }
  useEffect(() => { setMessage(null); setPasted(''); window.jsd.style.get(platform).then(show).catch(() => show(null)) }, [platform])
  const run = async (what: string, call: () => Promise<{ ok: true; value: StyleProfileView } | { ok: false; error: string }>, done: string | ((v: StyleProfileView) => { tone: 'ok' | 'warn'; text: string })): Promise<void> => {
    setBusy(what); setMessage(null)
    const r = await call()
    setBusy('')
    if (r.ok) { show(r.value); setMessage(typeof done === 'string' ? { tone: 'ok', text: done } : done(r.value)) } else setMessage({ tone: 'bad', text: r.error })
  }
  const label = PLATFORM_LABEL[platform]
  const connected = accounts[platform]?.state === 'connected'
  const noAi = ai !== null && !ai.configured
  const when = (at: number | null): string => (at ? new Date(at).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '')
  const learnFromPlatform = (): Promise<void> => run('platform', () => window.jsd.style.learn(platform, true), readMessage)
  const learnHere = (): Promise<void> => run('learn', () => window.jsd.style.learn(platform, false), readMessage)
  const total = view ? view.available.platform + view.available.pasted : 0
  return (
    <Card data-style-card>
      <div className="mb-1 flex items-center gap-2"><PenLine className="size-4 text-indigo-500" /><h2 className="text-[14px] font-semibold">Your writing style</h2></div>
      <p className="mb-3 text-[12.5px] text-zinc-500">AI drafts your replies and posts the way you write in English: your grammar, sentence length, vocabulary and word choice. Only your style is learned, never what you wrote: drafts never reuse your sentences, topics or facts, and each draft is checked for copied words. Your texts are sent to the AI service once to describe your style; the samples stay on this Mac. Nothing is read from {label} unless you click Learn or Refresh.</p>
      <div className="mb-3" data-style-platform><Segmented value={platform} onChange={setPlatform} options={PLATFORMS.map((p) => ({ value: p, label: <><PlatformMark platform={p} size="sm" />{PLATFORM_LABEL[p]}</> }))} /></div>
      {noAi && <Notice tone="warn">AI is not set up yet, so your style can't be learned. An administrator can add the API key above.</Notice>}
      {view && (
        <div className="grid gap-3">
          {view.refreshSuggested && (
            <div data-style-refresh><Notice tone="warn" actions={<>
              <Button variant="secondary" icon={<RefreshCw className="size-4" />} busy={busy === 'platform'} disabled={!!busy || !connected || noAi} onClick={learnFromPlatform} data-style-refresh-now>Refresh</Button>
              <Button variant="ghost" disabled={!!busy} onClick={() => run('snooze', () => window.jsd.style.snooze(platform), 'We\'ll ask again in a week.')} data-style-not-now>Not now</Button>
            </>}>Your {label} style was last read from {label} on {when(view.platformReadAt)}, over {STYLE_REFRESH_DAYS} days ago. Refresh it with what you've posted there since? Only the newer posts and comments are read.</Notice></div>
          )}
          {view.exists && (
            <div className="grid gap-3 rounded-lg border border-zinc-200 p-3 dark:border-zinc-800" data-style-profile>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[12.5px]">
                <label className="flex items-center gap-2"><input type="checkbox" checked={view.enabled} disabled={!!busy} onChange={(e) => run('toggle', () => window.jsd.style.update(platform, { enabled: e.target.checked }), e.target.checked ? 'Drafts use your style.' : 'Drafts use the house style.')} data-style-enabled />Use my style in {label} drafts</label>
                <label className="flex items-center gap-2" title="No emoji, dashes or hashtags, and the other house rules"><input type="checkbox" checked={view.keepHouseStyle} disabled={!!busy} onChange={(e) => run('house', () => window.jsd.style.update(platform, { keepHouseStyle: e.target.checked }), 'Saved.')} data-style-house />Keep the house style rules (no emoji, dashes or hashtags)</label>
              </div>
              {view.note && <p className="text-[12.5px] text-amber-700 dark:text-amber-400" data-style-note>{view.note}</p>}
              {view.measured.length > 0 && (
                <div><p className="mb-1 text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Measured on this Mac</p>
                  <ul className="list-disc pl-5 text-[12.5px] text-zinc-600 dark:text-zinc-400" data-style-measured>{view.measured.map((m) => <li key={m}>{m}</li>)}</ul></div>
              )}
              {view.describedAt && <>
                <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">How you write (you can edit this)</span>
                  <Textarea rows={4} value={description} onChange={(e) => setDescription(e.target.value)} disabled={!!busy} data-style-description /></label>
                {view.styleWords.length > 0 && <p className="text-[12.5px] text-zinc-600 dark:text-zinc-400" data-style-words>Words you often use: <span className="inline-flex flex-wrap gap-1 align-middle">{view.styleWords.map((w) => <Badge key={w} tone="neutral" icon={false}>{w}</Badge>)}</span></p>}
                {description !== view.description && <div><Button variant="secondary" busy={busy === 'save'} onClick={() => run('save', () => window.jsd.style.update(platform, { description }), 'Saved.')} data-style-save>Save description</Button></div>}
              </>}
              <p className="text-[12px] text-zinc-500" data-style-from>Learned from {view.samples} English {view.samples === 1 ? 'post or comment' : 'posts and comments'}{view.describedAt ? ` on ${when(view.describedAt)}` : ''}{view.platformReadAt ? ` · last read from ${label} on ${when(view.platformReadAt)}` : ''}. Only what you wrote yourself on {label} (or pasted) is used, never replies and posts made in this app. After {STYLE_REFRESH_DAYS} days you're asked whether to refresh it from {label}.</p>
            </div>
          )}
          <div className="grid gap-2">
            <label className="block"><span className="mb-1.5 block text-[12px] font-medium text-zinc-600 dark:text-zinc-400">Paste some of your {label} posts or comments (optional; separate them with a blank line)</span>
              <Textarea rows={3} value={pasted} onChange={(e) => setPasted(e.target.value)} disabled={!!busy} placeholder="Paste a few things you wrote, in your own words…" data-style-paste /></label>
            <div className="flex flex-wrap items-center gap-2">
              {pasted.trim() && <Button variant="secondary" busy={busy === 'paste'} disabled={!!busy} onClick={() => run('paste', async () => { const r = await window.jsd.style.addSamples(platform, pasted); if (r.ok) setPasted(''); return r }, 'Added. Click Learn to use them.')} data-style-add>Add these</Button>}
              {view.canReadPlatform && <Button icon={<Sparkles className="size-4" />} busy={busy === 'platform'} disabled={!!busy || !connected || noAi} title={connected ? undefined : `Connect ${label} on the Accounts page first`} onClick={learnFromPlatform} data-style-learn-platform>{view.platformReadAt ? `Refresh from ${label}` : `Learn from ${label}`}</Button>}
              <Button variant={view.canReadPlatform ? 'secondary' : 'primary'} icon={<Sparkles className="size-4" />} busy={busy === 'learn'} disabled={!!busy || noAi || total === 0} onClick={learnHere} data-style-learn>{view.exists ? 'Learn again from these' : 'Learn from pasted text'}</Button>
              {view.exists && <Button variant="ghost" icon={<Trash2 className="size-4" />} disabled={!!busy} onClick={async () => { if (await window.jsd.system.confirm(`Delete your ${label} writing style?`, 'The description and the samples read or pasted for it are deleted. Your posts and comments in the app stay.')) void run('delete', () => window.jsd.style.remove(platform), 'Deleted.') }} data-style-delete>Delete my style</Button>}
            </div>
            <p className="text-[12px] text-zinc-500" data-style-available>
              {`Learn from ${label} reads your own latest ${STYLE_READ_PER_KIND} posts and ${STYLE_READ_PER_KIND} comments there (a few page loads, within the daily limit)${connected ? '' : `; connect ${label} on the Accounts page first`}. `}
              Ready to learn from: {view.available.platform} read from {label}, {view.available.pasted} pasted. At least {STYLE_MIN_SAMPLES} English ones are needed.
            </p>
          </div>
          {message && <div data-style-message><Notice tone={message.tone}>{message.text}</Notice></div>}
        </div>
      )}
    </Card>
  )
}
