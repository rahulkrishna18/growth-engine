import { useEffect, useState } from 'react'
import { LogIn, LogOut, RefreshCw } from 'lucide-react'
import { PLATFORMS, PLATFORM_LABEL, type AccountState, type Platform, type SystemInfo } from '@shared/types'
import { Badge, Button, Card, Notice, PageHeader, PlatformMark } from '../components/ui'
import { timeAgo } from '../lib/format'
import { useStore } from '../lib/store'
import { thisComputer } from '../lib/platform'

const WHAT: Record<Platform, string> = {
  linkedin: 'Search posts, comment, publish, edit and delete posts.',
  reddit: 'Search posts and comment. Posts are published by you in Chrome.',
  x: 'Search posts, reply, publish and delete posts.',
}

function StateBadge({ a }: { a: AccountState }) {
  if (a.signingIn) return <Badge tone="busy">Signing in…</Badge>
  switch (a.state) {
    case 'connected': return <Badge tone="ok">Connected</Badge>
    case 'checking': return <Badge tone="busy">Checking…</Badge>
    case 'blocked': return <Badge tone="bad">Blocked by site</Badge>
    case 'error': return <Badge tone="warn">Check failed</Badge>
    case 'disconnected': return <Badge tone="neutral">Not connected</Badge>
    default: return <Badge tone="neutral">Unknown</Badge>
  }
}

export function Accounts() {
  const { accounts, signIn } = useStore()
  const [error, setError] = useState('')
  const [info, setInfo] = useState<SystemInfo | null>(null)
  useEffect(() => { window.jsd.system.info().then(setInfo) }, [])
  const connected = PLATFORMS.filter((p) => accounts[p].state === 'connected').length
  const firstRun = connected === 0 && PLATFORMS.every((p) => ['unknown', 'disconnected'].includes(accounts[p].state))

  const connect = async (platform: Platform) => {
    setError('')
    const r = await window.jsd.accounts.signIn(platform)
    if (!r.ok) setError(r.error)
  }
  const signOut = async (platform: Platform) => {
    if (!await window.jsd.system.confirm(`Sign out of ${PLATFORM_LABEL[platform]}?`, 'This removes its saved session from this app.')) return
    const r = await window.jsd.accounts.signOut(platform)
    if (!r.ok) setError(r.error)
  }

  return (
    <div>
      <PageHeader title="Accounts" subtitle={`One saved session per platform, shared by everyone who uses the app on ${thisComputer}. Everything runs on ${thisComputer}.`}
        actions={<Button variant="secondary" icon={<RefreshCw className="size-4" />} onClick={() => window.jsd.accounts.refresh()}>Check all</Button>} />

      {firstRun && (
        <Card className="mb-6 bg-gradient-to-br from-indigo-50 to-white dark:from-indigo-950/40 dark:to-zinc-900">
          <h2 className="text-[15px] font-semibold">Welcome to Growth Engine</h2>
          <ol className="mt-2 list-decimal space-y-1 pl-5 text-[13px] text-zinc-600 dark:text-zinc-400">
            <li>Connect the platforms you use below. A sign-in window opens; sign in with your password. It closes by itself once you're in.</li>
            <li>Create a <b>Project</b> with what to look for, then find conversations in its <b>Discovery</b> and reply from the app.</li>
            <li>Publish in <b>Compose</b>. Reddit posts open in Chrome for you to post.</li>
          </ol>
        </Card>
      )}

      {signIn && (
        <div className="mb-5">
          <Notice tone={signIn.phase === 'detected' ? 'ok' : 'busy'} actions={<Button variant="secondary" onClick={() => window.jsd.accounts.finishSignIn()}>{signIn.phase === 'detected' ? 'Done' : 'Close window'}</Button>}>
            {signIn.phase === 'detected'
              ? signIn.already
                ? `Already signed in to ${PLATFORM_LABEL[signIn.platform]}. The window stays open in case you want to switch accounts; click Done when finished.`
                : `Signed in to ${PLATFORM_LABEL[signIn.platform]}. Saving and closing the window…`
              : `A sign-in window for ${PLATFORM_LABEL[signIn.platform]} is open. Sign in there with your password; it closes by itself once you're signed in. ("Continue with Google/Apple" may not work in this window.)`}
          </Notice>
        </div>
      )}
      {error && <div className="mb-5"><Notice tone="bad">{error}</Notice></div>}

      <div className="grid gap-4">
        {PLATFORMS.map((p) => {
          const a = accounts[p]
          const isConnected = a.state === 'connected'
          return (
            <Card key={p} className="flex items-center gap-4">
              <PlatformMark platform={p} size="lg" />
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2.5">
                  <span className="text-[15px] font-semibold">{PLATFORM_LABEL[p]}</span>
                  <span data-account-status={p}><StateBadge a={a} /></span>
                </div>
                <p className="mt-0.5 text-[12.5px] text-zinc-500">{a.detail || WHAT[p]}</p>
                <p className="mt-0.5 text-[11.5px] text-zinc-400">Last checked {timeAgo(a.checkedAt)}</p>
              </div>
              <div className="flex gap-2">
                <Button variant="ghost" title="Check now" icon={<RefreshCw className="size-4" />} onClick={() => window.jsd.accounts.refresh(p)} disabled={a.signingIn || a.state === 'checking'} />
                {isConnected && <Button variant="danger" icon={<LogOut className="size-4" />} onClick={() => signOut(p)}>Sign out</Button>}
                <Button variant={isConnected ? 'secondary' : 'primary'} icon={<LogIn className="size-4" />} onClick={() => connect(p)} disabled={!!signIn} data-connect={p}>
                  {isConnected ? 'Reconnect' : 'Connect'}
                </Button>
              </div>
            </Card>
          )
        })}

        <Card className="flex items-center gap-4">
          <span className="inline-flex size-10 items-center justify-center rounded-lg bg-zinc-100 text-[11px] font-semibold text-zinc-500 dark:bg-zinc-800">Chrome</span>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5">
              <span className="text-[15px] font-semibold">Reddit posting</span>
              {info && (info.chrome.found ? <Badge tone="ok">Chrome found</Badge> : <Badge tone="warn">Chrome not found</Badge>)}
            </div>
            <p className="mt-0.5 text-[12.5px] text-zinc-500">
              Reddit removes posts made from automated browsers, so Reddit drafts open in Google Chrome and you click Post.
              The first time, sign in to Reddit in that Chrome window; it stays signed in.
            </p>
          </div>
          {info && !info.chrome.found && <Button variant="secondary" onClick={() => window.jsd.system.openExternal('https://www.google.com/chrome/')}>Get Chrome</Button>}
        </Card>
      </div>
    </div>
  )
}
