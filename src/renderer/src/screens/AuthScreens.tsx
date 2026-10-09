import { useState, type FormEvent, type ReactNode } from 'react'
import { LogIn, ShieldCheck } from 'lucide-react'
import { Button, Field, Input, Notice } from '../components/ui'
import { ThemeCycleButton } from '../components/ThemeControl'
import { useStore } from '../lib/store'

function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="drag flex h-full items-center justify-center bg-gradient-to-br from-zinc-50 via-white to-indigo-50 px-4 dark:from-zinc-950 dark:via-zinc-950 dark:to-indigo-950/40">
      <div className="no-drag w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 flex size-11 items-center justify-center rounded-xl bg-indigo-600 text-[15px] font-bold text-white shadow-sm">J</div>
          <h1 className="text-[20px] font-semibold tracking-tight">{title}</h1>
          <p className="mt-1 text-[13px] text-zinc-500">{subtitle}</p>
        </div>
        <div className="rounded-2xl border border-zinc-200 bg-white p-6 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">{children}</div>
        <div className="mt-4 flex justify-center"><ThemeCycleButton /></div>
      </div>
    </div>
  )
}

function Remember({ checked, onChange }: { checked: boolean; onChange(v: boolean): void }) {
  return (
    <label className="flex items-center gap-2 text-[13px] text-zinc-600 dark:text-zinc-400">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-remember /> Keep me signed in on this Mac
    </label>
  )
}

export function SetupScreen() {
  const { setAuth } = useStore()
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [remember, setRemember] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (password !== repeat) { setError('The two passwords are different.'); return }
    setBusy(true); setError('')
    const r = await window.jsd.auth.setup({ name, email, password, remember })
    setBusy(false)
    if (r.ok) setAuth(r.value); else setError(r.error)
  }
  return (
    <AuthFrame title="Set up Growth Engine" subtitle="Create the administrator account. You can add other people afterwards.">
      <form onSubmit={submit} className="grid gap-4" data-setup-form>
        <Field label="Your name"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus required data-name /></Field>
        <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required data-email /></Field>
        <Field label="Password" hint="at least 8 characters"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required data-password /></Field>
        <Field label="Repeat password"><Input type="password" value={repeat} onChange={(e) => setRepeat(e.target.value)} required data-password-repeat /></Field>
        <Remember checked={remember} onChange={setRemember} />
        {error && <Notice tone="bad">{error}</Notice>}
        <Button type="submit" busy={busy} icon={<ShieldCheck className="size-4" />} data-submit>Create administrator</Button>
        <p className="text-[12px] text-zinc-500">Searches, comments and posts made before this are kept and assigned to you.</p>
      </form>
    </AuthFrame>
  )
}

export function SignInScreen() {
  const { setAuth } = useStore()
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    const r = await window.jsd.auth.signIn({ email, password, remember })
    setBusy(false)
    if (r.ok) setAuth(r.value); else { setError(r.error); setPassword('') }
  }
  return (
    <AuthFrame title="Sign in" subtitle="Growth Engine">
      <form onSubmit={submit} className="grid gap-4" data-signin-form>
        <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required data-email /></Field>
        <Field label="Password"><Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required data-password /></Field>
        <Remember checked={remember} onChange={setRemember} />
        {error && <div data-signin-error><Notice tone="bad">{error}</Notice></div>}
        <Button type="submit" busy={busy} icon={<LogIn className="size-4" />} data-submit>Sign in</Button>
        <p className="text-[12px] text-zinc-500">Forgot your password? An administrator can set a new one in Users.</p>
      </form>
    </AuthFrame>
  )
}
