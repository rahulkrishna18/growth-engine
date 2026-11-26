import { useState, type FormEvent, type InputHTMLAttributes, type ReactNode } from 'react'
import { Eye, EyeOff, LogIn, UserPlus } from 'lucide-react'
import { Button, Field, Input, Notice } from '../components/ui'
import { GrowthEngineLogo } from '../components/Brand'
import { PasswordRules } from '../components/PasswordRules'
import { ThemeCycleButton } from '../components/ThemeControl'
import { useStore } from '../lib/store'
import { thisComputer } from '../lib/platform'

// A password box with an eye button to show what was typed (Rahul 23 Nov).
function PasswordInput(p: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  const [shown, setShown] = useState(false)
  return (
    <div className="relative">
      <Input {...p} type={shown ? 'text' : 'password'} className={`pr-9 ${p.className || ''}`} />
      <button type="button" onClick={() => setShown(!shown)} title={shown ? 'Hide password' : 'Show password'} aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown} data-show-password
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center rounded-r-lg text-zinc-400 hover:text-zinc-700 dark:hover:text-zinc-200">
        {shown ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
      </button>
    </div>
  )
}

function AuthFrame({ title, subtitle, children }: { title: string; subtitle: string; children: ReactNode }) {
  return (
    <div className="drag flex h-full items-center justify-center bg-gradient-to-br from-zinc-50 via-white to-indigo-50 px-4 dark:from-zinc-950 dark:via-zinc-950 dark:to-indigo-950/40">
      <div className="no-drag w-full max-w-sm">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-4 flex justify-center"><GrowthEngineLogo className="w-56" /></div>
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
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} data-remember /> Keep me signed in on {thisComputer}
    </label>
  )
}

type Tab = 'signin' | 'signup'

// Sign in and Sign up, always both. On a computer with no accounts yet it
// opens on Sign up. No roles are shown (T16).
export function AuthScreen({ firstRun }: { firstRun: boolean }) {
  const [tab, setTab] = useState<Tab>(firstRun ? 'signup' : 'signin')
  const tabClass = (t: Tab): string => `flex-1 rounded-md px-3 py-1.5 text-[13px] font-medium transition-colors ${tab === t
    ? 'bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-zinc-100'
    : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200'}`
  return (
    <AuthFrame title="Growth Engine" subtitle={tab === 'signin' ? 'Sign in to continue.' : firstRun ? `Create the first account on ${thisComputer}.` : 'Create your account.'}>
      <div className="mb-5 flex gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'signin'} className={tabClass('signin')} onClick={() => setTab('signin')} data-tab-signin>Sign in</button>
        <button type="button" role="tab" aria-selected={tab === 'signup'} className={tabClass('signup')} onClick={() => setTab('signup')} data-tab-signup>Sign up</button>
      </div>
      {tab === 'signin' ? <SignInForm firstRun={firstRun} onSignUp={() => setTab('signup')} /> : <SignUpForm firstRun={firstRun} />}
    </AuthFrame>
  )
}

function SignUpForm({ firstRun }: { firstRun: boolean }) {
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
    const r = await window.jsd.auth.signUp({ name, email, password, remember })
    setBusy(false)
    if (r.ok) setAuth(r.value); else setError(r.error)
  }
  return (
    // data-setup-form: the first-run form, as the end-to-end tests know it.
    <form onSubmit={submit} className="grid gap-4" data-signup-form {...(firstRun ? { 'data-setup-form': '' } : {})}>
      <Field label="Your name"><Input value={name} onChange={(e) => setName(e.target.value)} autoFocus required data-name /></Field>
      <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required data-email /></Field>
      <Field label="Password"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required data-password /><PasswordRules password={password} /></Field>
      <Field label="Repeat password"><PasswordInput value={repeat} onChange={(e) => setRepeat(e.target.value)} required data-password-repeat /></Field>
      <Remember checked={remember} onChange={setRemember} />
      {error && <div data-signup-error><Notice tone="bad">{error}</Notice></div>}
      <Button type="submit" busy={busy} icon={<UserPlus className="size-4" />} data-submit>Create account</Button>
    </form>
  )
}

function SignInForm({ firstRun, onSignUp }: { firstRun: boolean; onSignUp(): void }) {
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
    <form onSubmit={submit} className="grid gap-4" data-signin-form>
      {firstRun && (
        <Notice tone="warn">
          No accounts on {thisComputer} yet. Accounts are kept on each computer, so an account from another computer does not work here.{' '}
          <button type="button" className="font-medium underline" onClick={onSignUp}>Sign up</button> first.
        </Notice>
      )}
      <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus required data-email /></Field>
      <Field label="Password"><PasswordInput value={password} onChange={(e) => setPassword(e.target.value)} required data-password /></Field>
      <Remember checked={remember} onChange={setRemember} />
      {error && <div data-signin-error><Notice tone="bad">{error}</Notice></div>}
      <Button type="submit" busy={busy} icon={<LogIn className="size-4" />} data-submit>Sign in</Button>
      <p className="text-[12px] text-zinc-500">
        No account yet?{' '}
        <button type="button" className="text-indigo-600 hover:underline dark:text-indigo-400" onClick={onSignUp}>Sign up</button>
      </p>
    </form>
  )
}
