// Small UI kit (Tailwind). Light and dark follow the system setting.
import type { ButtonHTMLAttributes, HTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from 'react'
import { CircleCheck, CircleDashed, CircleX, LoaderCircle, TriangleAlert } from 'lucide-react'
import { PLATFORM_LABEL, type Platform } from '@shared/types'

const cx = (...c: (string | false | null | undefined)[]): string => c.filter(Boolean).join(' ')

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
const VARIANT: Record<Variant, string> = {
  primary: 'bg-indigo-600 text-white hover:bg-indigo-500 shadow-sm',
  secondary: 'bg-white text-zinc-800 ring-1 ring-zinc-200 hover:bg-zinc-50 dark:bg-zinc-800 dark:text-zinc-100 dark:ring-zinc-700 dark:hover:bg-zinc-700',
  ghost: 'text-zinc-600 hover:bg-zinc-100 dark:text-zinc-300 dark:hover:bg-zinc-800',
  danger: 'text-red-600 ring-1 ring-red-200 hover:bg-red-50 dark:text-red-400 dark:ring-red-900 dark:hover:bg-red-950',
}
export function Button({ variant = 'primary', busy, icon, className, children, disabled, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; busy?: boolean; icon?: ReactNode }) {
  return (
    <button
      {...rest}
      disabled={disabled || busy}
      className={cx('inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-lg px-3.5 text-[13px] font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-50', VARIANT[variant], className)}
    >
      {busy ? <LoaderCircle className="size-4 animate-spin" /> : icon}
      {children}
    </button>
  )
}

export function Card({ className, children, ...rest }: HTMLAttributes<HTMLDivElement> & { className?: string; children: ReactNode }) {
  // Default padding unless the caller sets its own (two padding classes would clash).
  const pad = /(^|\s)p-\d/.test(className || '') ? '' : 'p-5'
  return <div {...rest} className={cx('rounded-xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900', pad, className)}>{children}</div>
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: ReactNode }) {
  return (
    <div className="drag flex items-end justify-between gap-4 pb-6 pt-1">
      <div className="min-w-0">
        <h1 className="text-[22px] font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="mt-1 text-[13px] text-zinc-500 dark:text-zinc-400">{subtitle}</p>}
      </div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </div>
  )
}

const fieldClass = 'rounded-lg border border-zinc-200 bg-white px-3 py-2 text-[13px] outline-none transition placeholder:text-zinc-400 focus:border-indigo-500 focus:ring-2 focus:ring-indigo-500/20 dark:border-zinc-700 dark:bg-zinc-950'
export function Field({ label, hint, children, className }: { label: string; hint?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 flex items-baseline justify-between text-[12px] font-medium text-zinc-600 dark:text-zinc-400">{label}{hint && <span className="font-normal text-zinc-400">{hint}</span>}</span>
      {children}
    </label>
  )
}
// Full width unless the caller gives a width (two width classes would clash).
const widthOf = (className?: string): string => (/(^|\s)w-/.test(className || '') ? '' : 'w-full')
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(fieldClass, widthOf(p.className), p.className)} />
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea {...p} className={cx(fieldClass, widthOf(p.className), 'resize-y leading-relaxed', p.className)} />
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(fieldClass, widthOf(p.className), 'h-9 py-0', p.className)} />

export function Segmented<T extends string>({ value, options, onChange }: { value: T; options: { value: NoInfer<T>; label: ReactNode }[]; onChange(v: NoInfer<T>): void }) {
  return (
    <div className="inline-flex rounded-lg bg-zinc-100 p-0.5 dark:bg-zinc-800">
      {options.map((o) => (
        <button key={o.value} type="button" onClick={() => onChange(o.value)} data-option={o.value}
          className={cx('flex h-8 items-center gap-2 rounded-md px-3 text-[13px] font-medium transition',
            value === o.value ? 'bg-white shadow-sm dark:bg-zinc-950' : 'text-zinc-500 hover:text-zinc-800 dark:hover:text-zinc-200')}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

// Platform marks: plain lettermarks in each platform's colour (no logos).
const MARK: Record<Platform, { text: string; className: string }> = {
  linkedin: { text: 'in', className: 'bg-linkedin text-white' },
  reddit: { text: 'r/', className: 'bg-reddit text-white' },
  x: { text: '𝕏', className: 'bg-zinc-900 text-white dark:bg-white dark:text-zinc-900' },
}
export function PlatformMark({ platform, size = 'md' }: { platform: Platform; size?: 'sm' | 'md' | 'lg' }) {
  const s = size === 'sm' ? 'size-5 text-[10px] rounded' : size === 'lg' ? 'size-10 text-[15px] rounded-lg' : 'size-7 text-[12px] rounded-md'
  return <span title={PLATFORM_LABEL[platform]} className={cx('inline-flex shrink-0 items-center justify-center font-bold', s, MARK[platform].className)}>{MARK[platform].text}</span>
}

type Tone = 'ok' | 'warn' | 'bad' | 'busy' | 'neutral'
const TONE: Record<Tone, string> = {
  ok: 'bg-emerald-50 text-emerald-700 ring-emerald-600/20 dark:bg-emerald-950 dark:text-emerald-400 dark:ring-emerald-500/30',
  warn: 'bg-amber-50 text-amber-700 ring-amber-600/20 dark:bg-amber-950 dark:text-amber-400 dark:ring-amber-500/30',
  bad: 'bg-red-50 text-red-700 ring-red-600/20 dark:bg-red-950 dark:text-red-400 dark:ring-red-500/30',
  busy: 'bg-indigo-50 text-indigo-700 ring-indigo-600/20 dark:bg-indigo-950 dark:text-indigo-300 dark:ring-indigo-500/30',
  neutral: 'bg-zinc-100 text-zinc-600 ring-zinc-500/20 dark:bg-zinc-800 dark:text-zinc-400 dark:ring-zinc-600/30',
}
const TONE_ICON: Record<Tone, ReactNode> = {
  ok: <CircleCheck className="size-3.5" />, warn: <TriangleAlert className="size-3.5" />, bad: <CircleX className="size-3.5" />,
  busy: <LoaderCircle className="size-3.5 animate-spin" />, neutral: <CircleDashed className="size-3.5" />,
}
export function Badge({ tone, children, icon = true }: { tone: Tone; children: ReactNode; icon?: boolean }) {
  return <span className={cx('inline-flex items-center gap-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11.5px] font-medium ring-1 ring-inset', TONE[tone])}>{icon && TONE_ICON[tone]}{children}</span>
}

export function Notice({ tone, children, actions }: { tone: Tone; children: ReactNode; actions?: ReactNode }) {
  return (
    <div className={cx('flex flex-wrap items-center gap-3 rounded-lg px-3.5 py-3 text-[13px] ring-1 ring-inset', TONE[tone])}>
      <span className="shrink-0">{TONE_ICON[tone]}</span>
      <div className="selectable min-w-0 flex-1">{children}</div>
      {actions && <div className="flex shrink-0 gap-2">{actions}</div>}
    </div>
  )
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-zinc-300 px-6 py-14 text-center dark:border-zinc-700">
      <div className="mb-3 text-zinc-400">{icon}</div>
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 max-w-md text-[13px] text-zinc-500">{children}</div>}
    </div>
  )
}

export { cx }
