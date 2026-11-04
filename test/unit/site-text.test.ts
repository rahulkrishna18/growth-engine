import { describe, expect, it } from 'vitest'
import { HOME_CHARS, TOTAL_CHARS, isBlockedHost, isPrivateAddress, normalizeSiteUrl, pickPages, tidyPages } from '../../src/main/services/site-text'

describe('website addresses for AI setup', () => {
  it('adds https:// and drops the fragment', () => {
    const r = normalizeSiteUrl('  example.com/product#top ')
    expect(r.ok && r.value.href).toBe('https://example.com/product')
  })
  it('accepts only http and https, without credentials', () => {
    expect(normalizeSiteUrl('ftp://example.com').ok).toBe(false)
    expect(normalizeSiteUrl('file:///etc/passwd').ok).toBe(false)
    expect(normalizeSiteUrl('javascript:alert(1)').ok).toBe(false)
    expect(normalizeSiteUrl('https://user:pw@example.com').ok).toBe(false)
    expect(normalizeSiteUrl('').ok).toBe(false)
  })
  it('refuses addresses on the local network', () => {
    for (const u of ['http://localhost:3000', 'http://127.0.0.1', 'http://10.1.2.3', 'http://192.168.0.1', 'http://172.20.0.1', 'http://169.254.169.254', 'http://[::1]', 'http://printer.local', 'http://intranet', 'http://[::ffff:10.0.0.1]']) {
      expect(normalizeSiteUrl(u).ok, u).toBe(false)
    }
    expect(normalizeSiteUrl('http://8.8.8.8').ok).toBe(true)
    expect(normalizeSiteUrl('http://172.32.0.1').ok).toBe(true)
  })
  it('allows loopback only when asked (test scripts)', () => {
    expect(normalizeSiteUrl('http://127.0.0.1:8123/', true).ok).toBe(true)
    expect(normalizeSiteUrl('http://10.0.0.1/', true).ok).toBe(false)
    expect(isBlockedHost('localhost', true)).toBe(false)
  })
  it('classifies resolved addresses', () => {
    expect(isPrivateAddress('100.64.1.1')).toBe(true)
    expect(isPrivateAddress('fd00::1')).toBe(true)
    expect(isPrivateAddress('fe80::1')).toBe(true)
    expect(isPrivateAddress('2606:4700::1111')).toBe(false)
    expect(isPrivateAddress('93.184.216.34')).toBe(false)
  })
})

describe('choosing pages to read', () => {
  const home = new URL('https://www.acme.com/')
  const links = [
    { href: '/features', text: 'Features' },
    { href: 'https://acme.com/pricing/', text: 'Pricing' },
    { href: '/pricing?plan=pro', text: 'Pro' },
    { href: '/about', text: 'About us' },
    { href: '/solutions/support-teams', text: 'For support teams' },
    { href: '/login', text: 'Log in' },
    { href: '/privacy', text: 'Privacy' },
    { href: '/blog/how-we-hire', text: 'Our product team' },
    { href: '/brochure.pdf', text: 'Product brochure' },
    { href: 'https://twitter.com/acme', text: 'Product updates' },
    { href: '/#features', text: 'Features' },
    { href: 'mailto:hi@acme.com', text: 'Contact' },
    { href: '/random', text: 'Something' },
  ]
  it('keeps product pages on the same site, best first, once each', () => {
    const picked = pickPages(home, links)
    expect(picked[0]).toBe('https://www.acme.com/features')
    expect(picked).toContain('https://acme.com/pricing')
    expect(picked.filter((u) => u.includes('pricing'))).toHaveLength(1)
    expect(picked).toContain('https://www.acme.com/about')
    expect(picked).toContain('https://www.acme.com/solutions/support-teams')
    for (const bad of ['login', 'privacy', 'blog', '.pdf', 'twitter', 'mailto', 'random']) expect(picked.join(' ')).not.toContain(bad)
  })
  it('respects the limit', () => {
    expect(pickPages(home, links, 2)).toHaveLength(2)
  })
})

describe('page text', () => {
  it('drops menu lines repeated on later pages and caps the size', () => {
    const menu = 'Features\nPricing\nAbout'
    const pages = tidyPages([
      { url: 'https://a.com/', title: ' Acme   home ', description: '', text: `${menu}\n\n\n  Acme   helps support teams.  \n${'x'.repeat(HOME_CHARS + 500)}` },
      { url: 'https://a.com/features', title: 'Features', description: 'd', text: `${menu}\nShared inbox for every channel.` },
    ])
    expect(pages[0].title).toBe('Acme home')
    expect(pages[0].text.startsWith('Features\nPricing\nAbout\nAcme helps support teams.')).toBe(true)
    expect(pages[0].text.length).toBe(HOME_CHARS)
    expect(pages[1].text).toBe('Shared inbox for every channel.')
  })
  it('keeps the whole site under the total', () => {
    const pages = tidyPages(Array.from({ length: 8 }, (_, i) => ({ url: `https://a.com/${i}`, title: '', description: '', text: `${i} `.repeat(20_000) })))
    expect(pages.reduce((n, p) => n + p.text.length, 0)).toBeLessThanOrEqual(TOTAL_CHARS)
  })
})
