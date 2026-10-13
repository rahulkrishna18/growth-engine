import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { KeyRound, Power, UserPlus } from 'lucide-react'
import type { PublicUser, Role } from '@shared/types'
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Select } from '../components/ui'
import { timeAgo } from '../lib/format'
import { useStore } from '../lib/store'
import { thisComputer } from '../lib/platform'

// Administrators only (the main process checks this too).
export function UsersScreen() {
  const { auth } = useStore()
  const me = auth!.user!
  const [users, setUsers] = useState<PublicUser[]>([])
  const [adding, setAdding] = useState(false)
  const [message, setMessage] = useState<{ tone: 'ok' | 'bad'; text: string } | null>(null)
  const [resetFor, setResetFor] = useState<PublicUser | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const load = useCallback(async () => { setUsers(await window.jsd.users.list()) }, [])
  useEffect(() => { load() }, [load])

  const update = async (u: PublicUser, patch: { role?: Role; active?: boolean }) => {
    const r = await window.jsd.users.update(u.id, patch)
    setMessage(r.ok ? { tone: 'ok', text: `${u.name} updated.` } : { tone: 'bad', text: r.error })
    load()
  }
  // (window.prompt does not exist in Electron: an inline form instead.)
  const reset = async (e: FormEvent) => {
    e.preventDefault()
    if (!resetFor) return
    const r = await window.jsd.users.resetPassword(resetFor.id, newPassword)
    setMessage(r.ok ? { tone: 'ok', text: `New password set for ${resetFor.name}. Their kept sign-ins were ended.` } : { tone: 'bad', text: r.error })
    if (r.ok) { setResetFor(null); setNewPassword('') }
  }

  return (
    <div>
      <PageHeader title="Users" subtitle={`People who can sign in to this app on ${thisComputer}. Each sees their own projects and activity; administrators see everything.`}
        actions={<Button icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)} data-add-user>Add person</Button>} />
      {adding && <AddUser onDone={(added) => { setAdding(false); if (added) { setMessage({ tone: 'ok', text: `${added.name} can now sign in.` }); load() } }} />}
      {message && <div className="mb-4"><Notice tone={message.tone}>{message.text}</Notice></div>}
      {resetFor && (
        <Card className="mb-5">
          <form onSubmit={reset} className="flex flex-wrap items-end gap-3" data-reset-form>
            <Field label={`New password for ${resetFor.name}`} hint="at least 8 characters; tell them yourself" className="min-w-[260px] flex-1">
              <Input type="text" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoFocus required />
            </Field>
            <Button variant="ghost" type="button" onClick={() => { setResetFor(null); setNewPassword('') }}>Cancel</Button>
            <Button type="submit">Set password</Button>
          </form>
        </Card>
      )}
      <Card className="overflow-x-auto p-0">
        <table className="w-full min-w-[640px] text-left text-[13px]" data-users-table>
          <thead className="border-b border-zinc-100 text-[12px] text-zinc-500 dark:border-zinc-800">
            <tr><th className="px-5 py-3 font-medium">Name</th><th className="font-medium">Role</th><th className="font-medium">Status</th><th className="font-medium">Last sign-in</th><th /></tr>
          </thead>
          <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {users.map((u) => (
              <tr key={u.id} data-user-row={u.email} className={u.active ? '' : 'opacity-60'}>
                <td className="px-5 py-3"><div className="font-medium">{u.name}{u.id === me.id && <span className="ml-1.5 text-[11.5px] text-zinc-400">(you)</span>}</div><div className="text-[12px] text-zinc-500">{u.email}</div></td>
                <td>
                  <Select value={u.role} onChange={(e) => update(u, { role: e.target.value as Role })} className="w-36" data-user-role>
                    <option value="member">Member</option><option value="admin">Administrator</option>
                  </Select>
                </td>
                <td>{u.active ? <Badge tone="ok">Active</Badge> : <Badge tone="neutral" icon={false}>Switched off</Badge>}</td>
                <td className="text-zinc-500">{timeAgo(u.lastLoginAt)}</td>
                <td className="pr-5">
                  <div className="flex justify-end gap-1">
                    <Button variant="ghost" icon={<KeyRound className="size-4" />} onClick={() => { setResetFor(u); setNewPassword('') }} title="Set a new password">Password</Button>
                    <Button variant="ghost" icon={<Power className="size-4" />} onClick={() => update(u, { active: !u.active })} data-user-toggle>{u.active ? 'Switch off' : 'Switch on'}</Button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <p className="mt-3 text-[12px] text-zinc-500">People are switched off rather than deleted, so their history and reports stay complete. Social accounts (Accounts page) are shared by everyone on {thisComputer} for now.</p>
    </div>
  )
}

function AddUser({ onDone }: { onDone(added: PublicUser | null): void }) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState<Role>('member')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const submit = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true); setError('')
    const r = await window.jsd.users.create({ name, email, password, role })
    setBusy(false)
    if (r.ok) onDone(r.value); else setError(r.error)
  }
  return (
    <Card className="mb-5">
      <form onSubmit={submit} className="grid gap-4" data-add-user-form>
        <h2 className="text-[14px] font-semibold">Add a person</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Name"><Input value={name} onChange={(e) => setName(e.target.value)} required autoFocus data-name /></Field>
          <Field label="Email"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required data-email /></Field>
          <Field label="First password" hint="tell them yourself; at least 8 characters"><Input type="text" value={password} onChange={(e) => setPassword(e.target.value)} required data-password /></Field>
          <Field label="Role"><Select value={role} onChange={(e) => setRole(e.target.value as Role)} data-role><option value="member">Member</option><option value="admin">Administrator</option></Select></Field>
        </div>
        {error && <Notice tone="bad">{error}</Notice>}
        <div className="flex justify-end gap-2"><Button variant="ghost" type="button" onClick={() => onDone(null)}>Cancel</Button><Button type="submit" busy={busy} data-submit>Add person</Button></div>
      </form>
    </Card>
  )
}
