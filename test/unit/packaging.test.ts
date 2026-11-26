// The installed Mac app finds its helper apps by its bundle name
// ("<CFBundleName> Helper.app"); a renamed bundle stops it at launch
// ("Unable to find helper app", 23 Nov 2026).
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

describe('packaging', () => {
  it('electron-builder.yml does not rename the Mac app bundle', () => {
    const yml = readFileSync(new URL('../../electron-builder.yml', import.meta.url), 'utf8')
    expect(yml.split('\n').filter((l) => !l.trim().startsWith('#')).join('\n')).not.toMatch(/CFBundleName|CFBundleExecutable/)
  })
})
