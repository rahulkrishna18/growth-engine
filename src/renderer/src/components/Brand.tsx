// The Growth Engine logo, in the version that suits the current light or dark mode,
// and the infinity mark alone (for small spaces).
import logoLight from '../assets/brand/ge-logo-light.png'
import logoDark from '../assets/brand/ge-logo-dark.png'
import mark from '../assets/brand/ge-mark.png'
import { cx } from './ui'

export function GrowthEngineLogo({ className }: { className?: string }) {
  return (
    <>
      <img src={logoLight} alt="Growth Engine AI Labs" draggable={false} className={cx('block dark:hidden', className)} data-logo="light" />
      <img src={logoDark} alt="Growth Engine AI Labs" draggable={false} className={cx('hidden dark:block', className)} data-logo="dark" />
    </>
  )
}

export function GrowthEngineMark({ className }: { className?: string }) {
  return <img src={mark} alt="Growth Engine" draggable={false} className={className} />
}
