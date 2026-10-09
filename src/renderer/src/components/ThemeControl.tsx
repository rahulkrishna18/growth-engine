import type { ReactNode } from 'react'
import { Monitor, Moon, Sun } from 'lucide-react'
import { THEMES, type ThemeSource } from '@shared/types'
import { useStore } from '../lib/store'
import { Segmented } from './ui'

const META: Record<ThemeSource, { label: string; icon: ReactNode }> = {
  system: { label: 'System', icon: <Monitor className="size-4" /> },
  light: { label: 'Light', icon: <Sun className="size-4" /> },
  dark: { label: 'Dark', icon: <Moon className="size-4" /> },
}

// Settings: System / Light / Dark.
export function ThemeSegmented() {
  const { theme, setTheme } = useStore()
  return <Segmented value={theme} onChange={setTheme} options={THEMES.map((t) => ({ value: t, label: <span data-theme-option={t} className="flex items-center gap-1.5">{META[t].icon}{META[t].label}</span> }))} />
}

// Sidebar: one button that cycles System → Light → Dark.
export function ThemeCycleButton() {
  const { theme, setTheme } = useStore()
  const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length]
  return (
    <button onClick={() => setTheme(next)} title={`Appearance: ${META[theme].label}. Click for ${META[next].label}.`} data-theme-cycle
      className="flex h-7 w-full items-center justify-center gap-2 rounded-md px-2 text-[12px] text-zinc-500 transition hover:bg-zinc-200/60 hover:text-zinc-800 min-[1180px]:w-auto min-[1180px]:justify-start dark:hover:bg-zinc-800/60 dark:hover:text-zinc-200">
      {META[theme].icon}<span className="hidden min-[1180px]:inline">{META[theme].label}</span>
    </button>
  )
}
