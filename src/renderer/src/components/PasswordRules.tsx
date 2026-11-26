// What a new password still needs, ticked off as you type (D15).
import { Check, Circle } from 'lucide-react'
import { PASSWORD_RULES } from '@shared/password'
import { cx } from './ui'

export function PasswordRules({ password }: { password: string }) {
  return (
    <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[11.5px]" data-password-rules>
      {PASSWORD_RULES.map((r) => {
        const ok = r.ok(password)
        return (
          <li key={r.key} className={cx('flex items-center gap-1', ok ? 'text-emerald-600 dark:text-emerald-400' : 'text-zinc-500')} data-password-rule={r.key} data-ok={ok ? '1' : '0'}>
            {ok ? <Check className="size-3" /> : <Circle className="size-2.5" />}{r.label}
          </li>
        )
      })}
    </ul>
  )
}
