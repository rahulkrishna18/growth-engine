import type { JsdApi } from '../shared/ipc'

declare global {
  interface Window { jsd: JsdApi }
}
export {}
