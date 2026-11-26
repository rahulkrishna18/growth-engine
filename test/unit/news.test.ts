// News for a project (T05): the Google News search for a topic, reading its
// RSS feed (a sample in Google's shape, made-up stories), one key per story,
// news topics, the prompts, and storing and listing stories.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import { getNewsTopics, insertNews, knownStoryKeys, listNews, saveRanking, setNewsStatus, setNewsTopics, unrankedNews } from '../../src/main/db/repos/news'
import { NEWS_TOPICS_SYSTEM, draftPostPrompt, newsRankPrompt, newsTopicsPrompt } from '../../src/main/services/ai/prompts'
import { cleanTopics, englishHeadline, newsSearchUrl, parseNewsFeed, storyKey, withoutNewsLinks } from '../../src/main/services/news-text'

const item = (title: string, outlet: string, date: string, related = 0) => `<item>
  <title>${title} - ${outlet}</title>
  <link>https://news.google.com/rss/articles/CBMi${Buffer.from(title).toString('base64url').slice(0, 20)}?oc=5</link>
  <guid isPermaLink="false">x</guid>
  <pubDate>${date}</pubDate>
  <description>&lt;ol&gt;${'&lt;li&gt;&lt;a href="https://example.com"&gt;Same story&lt;/a&gt;&amp;nbsp;&amp;nbsp;&lt;font color="#6f6f6f"&gt;Other&lt;/font&gt;&lt;/li&gt;'.repeat(related)}&lt;/ol&gt;</description>
  <source url="https://${outlet.toLowerCase().replace(/\W/g, '')}.com">${outlet}</source>
</item>`
const FEED = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>"customer support AI" - Google News</title>
${item('Helpdesk startup raises $20M to automate customer support', 'TechCrunch', 'Tue, 10 Nov 2026 08:00:00 GMT', 4)}
${item('Why AI agents are changing support &amp; service teams', 'The Verge', 'Mon, 09 Nov 2026 12:30:00 GMT')}
${item('<![CDATA[Support teams & "AI": what works]]>', 'Wired', 'Sun, 08 Nov 2026 10:00:00 GMT', 1)}
</channel></rss>`

describe('Google News', () => {
  it('a topic becomes a quoted search for the last 7 days in English, without the leave-out words', () => {
    const url = new URL(newsSearchUrl('customer support AI', ['hiring', 'job opening', 'with "quotes"']))
    expect(url.origin + url.pathname).toBe('https://news.google.com/rss/search')
    expect(url.searchParams.get('q')).toBe('"customer support AI" -hiring -"job opening" when:7d')
    expect([url.searchParams.get('hl'), url.searchParams.get('gl'), url.searchParams.get('ceid')]).toEqual(['en-US', 'US', 'US:en'])
    expect(newsSearchUrl('x', [], 'http://127.0.0.1:9/')).toMatch(/^http:\/\/127\.0\.0\.1:9\/rss\/search\?/)
  })
  it('the second try for a topic: its words anywhere, not as a phrase', () => {
    expect(new URL(newsSearchUrl('named entity recognition', ['hiring'], undefined, false)).searchParams.get('q')).toBe('named entity recognition -hiring when:7d')
  })
  it('topic suggestions ask for headline words, not technical terms', () => {
    expect(NEWS_TOPICS_SYSTEM).toMatch(/the way news headlines say it/)
    expect(NEWS_TOPICS_SYSTEM).toMatch(/never technical method or engineering terms/)
  })
  it('Suggest again: the prompt names the current topics and asks for new ones; repeats are dropped', () => {
    const p = { name: 'P', description: '', context: '' }
    expect(newsTopicsPrompt(p)).not.toMatch(/already follows/)
    expect(newsTopicsPrompt(p, ['data privacy', 'PII detection software'])).toMatch(/already follows these topics and wants different ones: "data privacy", "PII detection software"\. Suggest 5 new topics/)
    expect(cleanTopics(['Data Privacy', 'AI regulation', 'healthcare AI'], ['data privacy'])).toEqual(['AI regulation', 'healthcare AI'])
  })

  it('reads the feed: headline without the outlet, outlet, link, date, and the outlets covering it', () => {
    const items = parseNewsFeed(FEED)
    expect(items).toHaveLength(3)
    expect(items[0]).toMatchObject({ title: 'Helpdesk startup raises $20M to automate customer support', outlet: 'TechCrunch', publishedAt: Date.UTC(2026, 10, 10, 8), coverage: 4 })
    expect(items[0].link).toMatch(/^https:\/\/news\.google\.com\/rss\/articles\//)
    expect(items[1]).toMatchObject({ title: 'Why AI agents are changing support & service teams', coverage: 1 })
    expect(items[2].title).toBe('Support teams & "AI": what works')
    expect(parseNewsFeed('<html>not a feed</html>')).toEqual([])
  })

  it('one key per story, whichever outlet; English headlines only', () => {
    expect(storyKey('Helpdesk startup raises $20M!')).toBe(storyKey('helpdesk startup raises 20m'))
    expect(englishHeadline('Helpdesk startup raises $20M to automate support')).toBe(true)
    expect(englishHeadline('Kundenservice mit KI: Start-up sammelt Millionen')).toBe(true)        // Latin letters: kept, the AI judges it
    expect(englishHeadline('客服人工智能初创公司融资两千万美元')).toBe(false)
    expect(englishHeadline('AI')).toBe(false)
  })

  it('news topics: short phrases, no quotes or duplicates, at most five', () => {
    expect(cleanTopics([{ topic: 'customer support AI' }, 'Zendesk', '"SaaS startups"', 'customer SUPPORT ai', 'a', 'one two three four five six seven', 'AI agents', 'help desk', 'extra one'])).toEqual(['customer support AI', 'Zendesk', 'SaaS startups', 'AI agents', 'help desk'])
    expect(cleanTopics('nope')).toEqual([])
  })
})

describe('news prompts', () => {
  const project = { name: 'Helpdesk Copilot', description: 'Drafts replies for support teams.', context: 'For small support teams.' }
  it('topics: journalist topics of four kinds from the facts, no invented companies', () => {
    const p = newsTopicsPrompt(project)
    expect(p).toContain('Helpdesk Copilot')
    expect(p).toContain('For small support teams.')
  })
  it('ranking: every headline with its id, outlet and outlets covering it, marked as content', () => {
    const p = newsRankPrompt(project, [{ id: '1', title: 'Support <b>teams</b> & AI', outlet: 'Wired "Mag"', coverage: 3 }])
    expect(p).toContain(`<headline id="1" outlet="Wired 'Mag'" outlets_covering="3">Support ‹b›teams‹/b› & AI</headline>`)
  })
  it('a post from news: headline, outlet and date, the angle, no link, no copying or invented details, the news to check', () => {
    const p = draftPostPrompt({ platform: 'linkedin', brief: 'b', promotion: 'auto', length: 'medium', news: { title: 'Support AI raises $20M', outlet: 'TechCrunch', publishedAt: Date.UTC(2026, 10, 10), link: 'https://news.google.com/a', why: 'It matters.', angle: 'Small teams first.' } })
    expect(p).toContain('<news outlet="TechCrunch" date="2026-11-10">')
    expect(p).toContain('<angle>Small teams first.</angle>')
    expect(p).toMatch(/you know only the headline, not the article/)
    expect(p).toMatch(/never quote or copy it, and never add details, numbers or quotes the headline does not give/)
    expect(p).toContain('Do not put any link or URL in the post.')
    expect(p).not.toContain('news.google.com')
    expect(p).toMatch(/List the news itself .* in claimsToCheck/)
    expect(draftPostPrompt({ platform: 'x', brief: 'b', promotion: 'auto', length: 'short', link: 'https://a.b' })).not.toContain('<news')
  })
})

describe('stored news', () => {
  beforeEach(async () => {
    await initDatabase(mkdtempSync(join(tmpdir(), 'jsd-news-')))
    db().prepare("INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at) VALUES ('ann', 'ann@example.com', 'Ann', 'x', 'admin', 1, 1)").run()
    db().prepare("INSERT INTO projects (id, user_id, name, created_at, updated_at) VALUES ('p1', 'ann', 'Helpdesk', 1, 1)").run()
  })
  afterEach(() => closeDatabase())

  it('topics per project; a story once; ranked best first, then trending, then newest; dismissed ones hidden', () => {
    expect(getNewsTopics(db(), 'p1')).toEqual([])
    setNewsTopics(db(), 'p1', ['customer support AI', 'Zendesk'])
    expect(getNewsTopics(db(), 'p1')).toEqual(['customer support AI', 'Zendesk'])
    const now = Date.UTC(2026, 10, 12)
    const s = (key: string, at: number, coverage: number) => ({ key, title: key, outlet: 'O', link: `https://n/${key}`, publishedAt: at, coverage, topic: 'Zendesk' })
    expect(insertNews(db(), 'p1', [s('a', now - 1000, 1), s('b', now - 2000, 6), s('c', now - 3000, 1), s('a', now, 9)], now)).toBe(3)
    expect([...knownStoryKeys(db(), 'p1')].sort()).toEqual(['a', 'b', 'c'])
    expect(unrankedNews(db(), 'p1', 2).map((i) => i.title)).toEqual(['b', 'a'])            // most covered, then newest
    const id = (t: string) => listNews(db(), 'p1', 0).find((i) => i.title === t)!.id
    saveRanking(db(), [{ id: id('a'), relevance: 80, why: 'w', angle: 'g' }, { id: id('b'), relevance: 30, why: '', angle: '' }])
    expect(listNews(db(), 'p1', 0).map((i) => [i.title, i.relevance])).toEqual([['a', 80], ['b', 30], ['c', null]])
    setNewsStatus(db(), id('c'), 'dismissed')
    expect(listNews(db(), 'p1', 0).map((i) => i.title)).toEqual(['a', 'b'])
    expect(listNews(db(), 'p1', now - 1500).map((i) => i.title)).toEqual(['a'])           // only the last days asked for
  })
})

describe('post from news: no Google News link', () => {
  it('a stray Google News link is taken out; other text and lines stay', () => {
    expect(withoutNewsLinks('Big news today.\n\nRead more: https://news.google.com/rss/articles/CBMiAbc?oc=5\nOur take.')).toBe('Big news today.\n\nRead more:\nOur take.')
    expect(withoutNewsLinks('See https://example.com/a')).toBe('See https://example.com/a')
  })
})
