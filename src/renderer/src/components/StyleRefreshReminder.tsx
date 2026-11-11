// The writing-style refresh reminder (T07), where replies and posts are
// written: when a platform's style was last read from the platform over 30
// days ago. Nothing is read unless the person clicks Refresh; "Not now" asks
// again in a week. Screens stay mounted, so it checks again each time its
// screen comes into view and when the window gets focus.
import { useEffect, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { PLATFORM_LABEL, STYLE_REFRESH_DAYS, type Platform, type StyleProfileView } from '@shared/types'
import { useStore } from '../lib/store'
import { Button, Notice } from './ui'
import { readMessage } from '@shared/style-messages'

export function StyleRefreshReminder({ platforms }: { platforms: Platform[] }) {
  const { accounts, ai } = useStore()
  const [due, setDue] = useState<StyleProfileView[]>([])
  const [busy, setBusy] = useState<Platform | null>(null)
  const [message, setMessage] = useState<{ tone: 'ok' | 'warn' | 'bad'; text: string } | null>(null)
  const key = platforms.join(',')
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let live = true
    const check = (): void => { Promise.all(platforms.map((p) => window.jsd.style.get(p))).then((views) => { if (live) setDue(views.filter((v) => v?.refreshSuggested)) }).catch(() => {}) }
    check()
    const seen = new IntersectionObserver((entries) => { if (entries.some((e) => e.isIntersecting)) check() })
    if (box.current) seen.observe(box.current)
    window.addEventListener('focus', check)
    return () => { live = false; seen.disconnect(); window.removeEventListener('focus', check) }
  }, [key]) // eslint-disable-line react-hooks/exhaustive-deps
  const drop = (p: Platform): void => setDue((d) => d.filter((v) => v.platform !== p))
  const refresh = async (p: Platform): Promise<void> => {
    setBusy(p); setMessage(null)
    const r = await window.jsd.style.learn(p, true)
    setBusy(null)
    if (r.ok) { drop(p); setMessage(readMessage(r.value)) } else setMessage({ tone: 'bad', text: r.error })
  }
  const notNow = async (p: Platform): Promise<void> => { drop(p); await window.jsd.style.snooze(p) }
  // One element always in the page (empty when nothing is due), so each new look is noticed.
  const empty = !due.length && !message
  return (
    <div ref={box} className={empty ? 'h-px' : 'mb-4 grid gap-2'} aria-hidden={empty || undefined} {...(empty ? {} : { 'data-style-reminder': true })}>
      {due.map((v) => {
        const label = PLATFORM_LABEL[v.platform]
        const connected = accounts[v.platform]?.state === 'connected'
        return (
          <Notice key={v.platform} tone="warn" actions={<>
            <Button variant="secondary" icon={<RefreshCw className="size-4" />} busy={busy === v.platform} disabled={!!busy || !connected || !ai?.configured} title={connected ? undefined : `Connect ${label} on the Accounts page first`} onClick={() => refresh(v.platform)} data-style-reminder-refresh={v.platform}>Refresh</Button>
            <Button variant="ghost" disabled={!!busy} onClick={() => notNow(v.platform)} data-style-reminder-not-now={v.platform}>Not now</Button>
          </>}>
            Your {label} writing style was last read from {label} over {STYLE_REFRESH_DAYS} days ago. Refresh it with what you've posted there since, so drafts keep sounding like you? Only newer posts and comments are read.
          </Notice>
        )
      })}
      {message && <div data-style-reminder-message><Notice tone={message.tone}>{message.text}</Notice></div>}
    </div>
  )
}
