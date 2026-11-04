// What a project needs before it can be saved, checked the same way in the
// editor and in the main process: something to search. A platform that is
// turned on needs at least one search phrase, and at least one platform must
// be turned on.
import { PLATFORMS, PLATFORM_LABEL, type ProjectInput } from './types'

export function searchSetupError(platforms: ProjectInput['platforms']): string | null {
  const on = PLATFORMS.filter((p) => platforms[p]?.enabled)
  const empty = on.filter((p) => !platforms[p].searchQueries.some((q) => q.trim()))
  if (empty.length) {
    const names = empty.map((p) => PLATFORM_LABEL[p]).join(' and ')
    return `Add at least one search phrase for ${names}, or turn ${empty.length === 1 ? 'it' : 'them'} off under “Where to look”.`
  }
  if (!on.length) return 'Add at least one search phrase under “Where to look”, so the project has something to search.'
  return null
}
