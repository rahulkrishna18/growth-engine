// Post cleaning. Fixtures are made up, with the exact layout seen in real
// LinkedIn results (2026-10-08), so no real people's posts live in the repo.
import { describe, expect, it } from 'vitest'
import {
  canonicalPost, cleanLinkedIn, cleanReddit, contentKey, keywordMatches, normalizeFoundPost, parseCount, relativeToMs, type RawFoundPost,
} from '../../src/shared/normalize'

const LINKEDIN_CARD = [
  'Feed post', '', 'Asha Example', '', ' ', ' • 3rd+', '', 'Head of Support at Example Corp ', '', '16h • ', '', 'Follow', '',
  'Our first-response time doubled when tickets piled up overnight.', '',
  'We fixed it with three changes:', '• triage rules', '• saved replies', '• one shared knowledge base', '',
  'Curious how other teams handle this.', '… more', '',
  'Support Operations Lead ', '', 'Example Corp', '', 'Remote', '', 'View job', '',
  '9 reactions', '9', '', '2 comments', '2 comments', '', 'Like', 'Comment', 'Repost', 'Send',
].join('\n')

const raw = (over: Partial<RawFoundPost>): RawFoundPost => ({
  platform: 'linkedin', url: '', title: '', body: '', author: '', headline: '', community: '', postedAt: '', relativeTime: '', query: 'q', ...over,
})

describe('LinkedIn cleaning (the duplicate-content fix)', () => {
  it('removes the header, footer and see-more residue, and reads the counts', () => {
    const r = cleanLinkedIn(LINKEDIN_CARD)
    expect(r.body.startsWith('Our first-response time doubled')).toBe(true)
    expect(r.body).not.toMatch(/Feed post|3rd\+|Asha Example|Head of Support|Follow|… more|reactions|\bLike\b|Repost|Send/)
    expect(r.body).toContain('• triage rules\n• saved replies') // the author's own lines stay
    expect(r.body).toContain('View job') // attachment text is content, not chrome
    expect(r.counts).toEqual({ likes: 9, comments: 2, shares: null, views: null })
    expect(r.relativeTime).toBe('16h')
  })

  it('reads "N and N others" and reposts; unknown counts stay null, never 0', () => {
    const r = cleanLinkedIn('Feed post\nSam\n2d • \nFollow\nShort post.\nPriya and 14 others\n3 reposts\nLike\nComment\nRepost\nSend')
    expect(r.counts).toEqual({ likes: 15, comments: null, shares: 3, views: null })
    expect(r.body).toBe('Short post.')
  })

  it('does not treat numbers in the post as counts', () => {
    const r = cleanLinkedIn('Feed post\nSam\n1w • \nFollow\nWe answered 5 comments a day in 2023.\n2024')
    expect(r.counts).toEqual({ likes: null, comments: null, shares: null, views: null })
    expect(r.body).toBe('We answered 5 comments a day in 2023.\n2024')
  })

  it('drops the duplicate title and estimates the original time from "16h"', () => {
    const fetchedAt = Date.UTC(2026, 9, 8, 12, 0, 0)
    const p = normalizeFoundPost(raw({ url: 'https://www.linkedin.com/feed/update/urn:li:activity:7381234567890123456/?utm_source=share&rcm=abc', title: LINKEDIN_CARD.replace(/\s+/g, ' '), body: LINKEDIN_CARD, author: 'Asha Example', headline: 'Head of Support at Example Corp', relativeTime: '16h' }), fetchedAt)
    expect(p.title).toBe('')
    expect(p.externalId).toBe('li:activity:7381234567890123456')
    expect(p.url).toBe('https://www.linkedin.com/feed/update/urn:li:activity:7381234567890123456/')
    expect(p.postedAt).toBe(fetchedAt - 16 * 3_600_000)
    expect(p.postedAtApprox).toBe(true)
  })
})

describe('Reddit and X', () => {
  it('Reddit: drops a first line that repeats the title, reads votes and comments', () => {
    const r = cleanReddit('Best helpdesk for a small team?', 'Best  helpdesk for a small team?\nWe are five people.\n\n12 votes · 7 comments')
    expect(r).toEqual({ body: 'We are five people.', counts: { likes: 12, comments: 7, shares: null, views: null } })
  })

  it('Reddit: exact time from the listing, canonical link without the slug', () => {
    const p = normalizeFoundPost(raw({ platform: 'reddit', url: 'https://www.reddit.com/r/sysadmin/comments/1Wx9AbC/best_helpdesk/?share_id=z', title: 'T', body: 'Body text', postedAt: '2026-10-07T10:00:00.000Z' }), 0)
    expect(p).toMatchObject({ externalId: 't3_1wx9abc', url: 'https://www.reddit.com/r/sysadmin/comments/1wx9abc/', postedAt: Date.parse('2026-10-07T10:00:00.000Z'), postedAtApprox: false, title: 'T' })
  })

  it('X: counts from the buttons; real zeros stay zeros', () => {
    const p = normalizeFoundPost(raw({ platform: 'x', url: 'https://x.com/someone/status/1844000000000000000?s=20', body: ' Hello ', counts: { likes: 0, replies: 1, reposts: 0, views: 245 } }), 0)
    expect(p).toMatchObject({ externalId: 'x:1844000000000000000', url: 'https://x.com/someone/status/1844000000000000000', body: 'Hello' })
    expect(p.counts).toEqual({ likes: 0, comments: 1, shares: 0, views: 245 })
    expect(normalizeFoundPost(raw({ platform: 'x', url: 'https://x.com/a/status/1', body: 'x' }), 0).counts).toEqual({ likes: null, comments: null, shares: null, views: null })
  })
})

describe('helpers', () => {
  it('parses counts and relative times', () => {
    expect([parseCount('1,234'), parseCount('1.2K'), parseCount('3M'), parseCount('abc'), parseCount('')]).toEqual([1234, 1200, 3_000_000, null, null])
    expect([relativeToMs('45m'), relativeToMs('2w'), relativeToMs('1mo'), relativeToMs('3yr'), relativeToMs('now'), relativeToMs('?')])
      .toEqual([45 * 60_000, 2 * 604_800_000, 2_592_000_000, 3 * 31_536_000_000, 0, null])
  })

  it('gives the same key to the same LinkedIn post under different links', () => {
    const a = canonicalPost('linkedin', 'https://www.linkedin.com/posts/asha-example_support-activity-7381234567890123456-AbCd?utm_source=share')
    const b = canonicalPost('linkedin', 'https://www.linkedin.com/feed/update/urn:li:activity:7381234567890123456/')
    expect(a).toEqual(b)
  })

  it('content key ignores links, case and punctuation; short text falls back to the id', () => {
    const k1 = contentKey({ title: '', body: 'Our first-response time DOUBLED! https://lnkd.in/abc', externalId: 'a' })
    const k2 = contentKey({ title: '', body: 'our first response time doubled', externalId: 'b' })
    expect(k1).toBe(k2)
    expect(contentKey({ title: '', body: 'hi', externalId: 'x:1' })).toBe('id:x:1')
  })

  it('reports which keywords matched, per group', () => {
    const contains = (t: string, k: string): boolean => t.toLowerCase().includes(k.toLowerCase())
    expect(keywordMatches('Helpdesk tickets pile up', [['helpdesk', 'support'], ['ticket', 'queue']], contains)).toEqual([['helpdesk'], ['ticket']])
  })
})

describe('counts shown without words (18 Nov 2026)', () => {
  const card = 'Feed post\nAda Lovelace\nEngineer\n2d •\nFollow\nPart 2 will apply it to a real use case.\n\n#Oracle #NLP\n\n'
  it('LinkedIn: three bare numbers at the end are reactions, comments and reposts, not post text', () => {
    const c = cleanLinkedIn(`${card}13\n4\n1\n​`)
    expect(c.body).toBe('Part 2 will apply it to a real use case.\n\n#Oracle #NLP')
    expect(c.counts).toEqual({ likes: 13, comments: 4, shares: 1, views: null })
  })
  it('LinkedIn: with fewer numbers only reactions are certain; the labels from the page say the rest', () => {
    expect(cleanLinkedIn(`${card}13\n2\n\u200b`).counts).toEqual({ likes: 13, comments: null, shares: null, views: null })
    expect(cleanLinkedIn(`${card}13\n2`).body).toMatch(/#NLP\n\n13\n2$/)   // no footer line: the post's own text
    const labelled = cleanLinkedIn(`${card}13\n2\n​\n13 reactions\n2 reposts`)
    expect(labelled.body).toBe('Part 2 will apply it to a real use case.\n\n#Oracle #NLP')
    expect(labelled.counts).toEqual({ likes: 13, comments: null, shares: 2, views: null })
  })
  it('Reddit: counts read beside the post on the classic search page are kept', () => {
    const p = normalizeFoundPost({ platform: 'reddit', url: 'https://old.reddit.com/r/Rag/comments/1xyhf48/x/', title: 'T', body: 'Hey everyone', author: 'a', headline: '', community: 'Rag', postedAt: '', relativeTime: '', query: '', counts: { likes: 2, replies: 7 }, fullText: true }, 0)
    expect(p.counts).toMatchObject({ likes: 2, comments: 7 })
    expect(p.url).toBe('https://www.reddit.com/r/Rag/comments/1xyhf48/')
  })
})
