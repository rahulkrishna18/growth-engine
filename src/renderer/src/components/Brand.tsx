// The Growth Engine mark (two rising chevrons on an indigo tile) and the logo:
// the mark next to the name. Drawn in SVG so it suits light and dark mode
// without image files. The app icons use the same mark (scripts/make-brand-assets.py).
import { cx } from './ui'

export function GrowthEngineMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" role="img" aria-label="Growth Engine" className={className}>
      <rect width="64" height="64" rx="14" fill="#4f46e5" />
      <path d="M18 36 L32 22 L46 36" fill="none" stroke="#fff" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M18 49 L32 35 L46 49" fill="none" stroke="#c7d2fe" strokeWidth="5.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  )
}

export function GrowthEngineLogo({ large, className }: { large?: boolean; className?: string }) {
  return (
    <div className={cx('flex items-center gap-2.5', className)}>
      <GrowthEngineMark className={large ? 'h-11 w-11' : 'h-8 w-8'} />
      <span className={cx('font-semibold tracking-tight text-zinc-900 dark:text-zinc-50', large ? 'text-[26px]' : 'text-[18px]')}>Growth Engine</span>
    </div>
  )
}
