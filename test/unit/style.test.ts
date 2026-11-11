// Writing style (T07): measuring English style on this Mac, the copy check,
// learning a style (test-mode AI) without letting content through, what
// drafts get, and the automatic refresh from posts made in the app.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PublicUser } from '@shared/types'
import { closeDatabase, db, initDatabase } from '../../src/main/db'
import { getStyle, saveStyle, styleSamples } from '../../src/main/db/repos/style'
import { findUserByEmail, insertUser, toPublicUser } from '../../src/main/db/repos/users'
import { analyzePrompt, draftPostPrompt, regeneratePrompt, styleBlock } from '../../src/main/services/ai/prompts'
import { addPastedSamples, copyWarning, draftStyle, learnStyle, removeStyle, snoozeStyleRefresh, styleView, updateStyle } from '../../src/main/services/style'
import { readMessage } from '@shared/style-messages'
import { cleanStyleWords, copiedRun, isEnglish, statsLines, styleStats, withoutCopies } from '../../src/main/services/style-text'

const SAMPLES = [
  "Honestly, we've tried this. It didn't scale past a dozen people, so we split the work by customer instead.",
  "That said, I'd start smaller. Pick one queue, organise it properly, and see what breaks first.",
  "Fair point. I don't think tooling is the problem here, it's the habit of answering everything at once.",
  "In my experience the colour coding helps for about a week. After that nobody looks at it.",
  "We've had better luck with a short checklist. It's boring, but it works and new people pick it up fast.",
  'Quick question: are you measuring first reply time or time to resolution? They pull in different directions.',
]

describe('measuring the style (no AI)', () => {
  it('tells English from other languages and from very short text', () => {
    expect(isEnglish(SAMPLES[0])).toBe(true)
    expect(isEnglish('Wir haben das ausprobiert und es hat nicht funktioniert, leider gar nicht.')).toBe(false)
    expect(isEnglish('ok thanks')).toBe(false)
  })

  it('counts sentence length, contractions, spelling, questions and "I" vs "we"', () => {
    const s = styleStats([...SAMPLES, 'Das ist kein englischer Text und wird beim Zählen ausgelassen, ganz sicher.'])
    expect(s.samples).toBe(6)
    expect(s.contractions).toBeGreaterThan(3)
    expect(s.spelling).toBe('british')                 // organise, colour
    expect(s.questions).toBeGreaterThan(0)
    expect(s.emoji).toBe(0)
    const lines = statsLines(s)
    expect(lines.join(' ')).toMatch(/contractions often/)
    expect(lines.join(' ')).toMatch(/British spelling/)
    expect(styleStats(['We organized the colors and analyzed the center of it, then organized it again for the team.']).spelling).toBe('american')
    expect(styleStats(['We promise to advise and supervise the exercise, and we will revise it, which is wise.']).spelling).toBe('unknown')
  })

  it('copy check: a run of 6 words in a row from earlier writing, ignoring case and punctuation', () => {
    expect(copiedRun('Look, it didn\'t scale past a dozen people for us either.', SAMPLES)).toBe("it didn't scale past a dozen")
    expect(copiedRun('It did not grow beyond twelve people for us.', SAMPLES)).toBe('')
  })

  it('a description keeps nothing of the texts: a copied run (also across a full stop) or a quote takes its sentences out', () => {
    expect(withoutCopies('Writes short sentences. Says "Honestly, we\'ve tried this. It didn\'t scale past" a lot. Uses contractions.', SAMPLES)).toBe('Writes short sentences. Says a lot. Uses contractions.')
    expect(withoutCopies('Often writes things like it didn\'t scale. Past a dozen people, so we split. Likes lists.', SAMPLES)).toBe('Likes lists.')
    expect(withoutCopies('Opens with "fair point" now and then.', SAMPLES)).toBe('Opens with "fair point" now and then.')   // a short quote is not content
  })

  it('style words: lower-case connectors only, no names, numbers or long phrases', () => {
    expect(cleanStyleWords(['honestly', 'that said', 'Salesforce', 'a bit', 'in my experience', 'a very long phrase here', 'Q3', 'honestly', 'I think'])).toEqual(['honestly', 'that said', 'a bit', 'in my experience', 'I think'])
  })
})

describe('what a read from the platform says', () => {
  const view = (over: object) => ({ platform: 'x', exists: true, enabled: true, keepHouseStyle: true, description: '', styleWords: [], measured: [], samples: 0, available: { platform: 0, pasted: 0, app: 1 }, describedAt: null, platformReadAt: 1, refreshSuggested: false, canReadPlatform: true, note: '', ...over }) as never
  it('nothing found is not "learned"; too few says how many more; enough says learned', () => {
    expect(readMessage(view({ lastRead: { found: 0, added: 0 } }))).toMatchObject({ tone: 'warn', text: expect.stringMatching(/^Found no posts or comments of yours on X since the last read, so there was nothing new to learn from\. .*paste a few/) })
    expect(readMessage(view({ lastRead: { found: 3, added: 3 }, samples: 3 }))).toMatchObject({ tone: 'warn', text: expect.stringMatching(/^Read 3 of your X posts and comments\. That's 3 English ones so far; at least 5/) })
    expect(readMessage(view({ lastRead: { found: 40, added: 12 }, samples: 40 }))).toEqual({ tone: 'ok', text: 'Read 40 of your X posts and comments (12 new). Your style is learned from 40 English posts and comments.' })
    expect(readMessage(view({ samples: 6 })).text).toBe('Your style is learned from 6 English posts and comments.')
  })
})

describe('the style in prompts', () => {
  const post = { platform: 'reddit' as const, title: 'Support queue', body: 'How do you split the queue?', author: 'u/a', community: 'sysadmin' }
  const style = { description: 'Writes short sentences.', measured: ['Uses contractions often.'], styleWords: ['honestly'], keepHouseStyle: true }
  it('style only: no reuse of content, correct English, facts and brand rules first, English only', () => {
    const b = styleBlock(style)
    expect(b).toMatch(/Imitate the style only\. Never reuse their sentences, topics, opinions, stories or facts/)
    expect(b).toMatch(/follow their patterns, not their mistakes/)
    expect(b).toMatch(/project facts and brand rules always come first/)
    expect(b).toMatch(/house style rules also come first/)
    expect(b).toMatch(/another language, ignore this section/)
    expect(styleBlock({ ...style, keepHouseStyle: false })).toMatch(/on emoji, dashes, exclamation marks or hashtags, follow this style; every other house rule still applies/)
    expect(styleBlock(null)).toBe('')
    expect(styleBlock({ ...style, description: '', measured: [] })).toBe('')
  })
  it('replies, new versions and post drafts carry it; without a style nothing changes', () => {
    expect(analyzePrompt(post, 'auto', [], style)).toContain('<your_writing_style>')
    expect(regeneratePrompt(post, 'auto', 'answer', [{ comment: 'x', angle: 'question' }], [], style)).toContain('<your_writing_style>')
    expect(draftPostPrompt({ platform: 'reddit', brief: 'b', promotion: 'auto', length: 'short', style })).toContain('<your_writing_style>')
    expect(analyzePrompt(post, 'auto', [])).not.toContain('your_writing_style')
  })
})

describe('learning a style', () => {
  let user: PublicUser
  const fake = process.env.JSD_AI_FAKE
  beforeEach(async () => {
    process.env.JSD_AI_FAKE = '1'
    await initDatabase(mkdtempSync(join(tmpdir(), 'jsd-style-')))
    insertUser(db(), { id: 'ann', email: 'ann@example.com', name: 'Ann', passwordHash: 'x', role: 'admin' })
    user = toPublicUser(findUserByEmail(db(), 'ann@example.com')!)
  })
  afterEach(() => { closeDatabase(); if (fake === undefined) delete process.env.JSD_AI_FAKE; else process.env.JSD_AI_FAKE = fake })

  it('needs enough English text; then describes it without any copied run, and cleans the style words', async () => {
    expect(addPastedSamples(user, 'linkedin', 'too short').ok).toBe(false)
    addPastedSamples(user, 'linkedin', SAMPLES.slice(0, 2).join('\n\n'))
    const few = await learnStyle(user, 'linkedin')
    if (!few.ok) throw new Error(few.error)
    expect(few.value).toMatchObject({ exists: true, samples: 2, describedAt: null })
    expect(few.value.note).toMatch(/Not enough/)
    expect(draftStyle('linkedin')).toBeNull()                    // too little: house style
    const added = addPastedSamples(user, 'linkedin', SAMPLES.slice(2).join('\n---\n'))
    expect(added.ok && added.value.available.pasted).toBe(6)
    const r = await learnStyle(user, 'linkedin')
    if (!r.ok) throw new Error(r.error)
    // The test AI tried to quote 8 words of the newest text: that sentence is cut.
    expect(r.value.description).toMatch(/short, direct sentences/)
    expect(copiedRun(r.value.description, SAMPLES)).toBe('')
    expect(r.value.styleWords).toEqual(['honestly', 'that said', 'a bit', 'in my experience'])
    expect(r.value.samples).toBe(6)
    expect(r.value.measured.length).toBeGreaterThan(2)
    expect(draftStyle('linkedin')).toMatchObject({ keepHouseStyle: true, styleWords: ['honestly', 'that said', 'a bit', 'in my experience'] })
    // Other platforms are separate.
    expect(styleView('x').exists).toBe(false)
  })

  it('reading the history is offered on every platform, and needs the account connected', async () => {
    for (const p of ['linkedin', 'reddit', 'x'] as const) expect(styleView(p).canReadPlatform).toBe(true)
    const r = await learnStyle(user, 'linkedin', { fromPlatform: true })
    expect(r.ok || r.error).toMatch(/Connect LinkedIn on the Accounts page first/)
  })

  it('copy check on drafts, switches, editing, a refresh suggested after 30 days, and deleting', async () => {
    addPastedSamples(user, 'reddit', SAMPLES.join('\n\n'))
    await learnStyle(user, 'reddit')
    expect(copyWarning('reddit', 'Sure, but it didn\'t scale past a dozen people here.')).toMatch(/repeats words from your earlier writing \("it didn't scale past a dozen…"\)/)
    expect(copyWarning('reddit', 'A fresh answer in new words.')).toBe('')
    updateStyle(user, 'reddit', { enabled: false })
    expect(draftStyle('reddit')).toBeNull()
    expect(copyWarning('reddit', 'it didn\'t scale past a dozen people')).toBe('')   // style off: no check
    const edited = updateStyle(user, 'reddit', { enabled: true, keepHouseStyle: false, description: '  Writes   plainly. ' })
    expect(edited.ok && [edited.value.description, edited.value.keepHouseStyle]).toEqual(['Writes plainly.', false])
    saveStyle(db(), 'reddit', { platform_read_at: Date.now() - 31 * 86_400_000 })
    expect(styleView('reddit').refreshSuggested).toBe(true)
    // "Not now": asked again after a week; a style that is off is never suggested.
    const now = Date.now()
    snoozeStyleRefresh('reddit', now)
    expect(styleView('reddit', now + 6 * 86_400_000).refreshSuggested).toBe(false)
    expect(styleView('reddit', now + 8 * 86_400_000).refreshSuggested).toBe(true)
    updateStyle(user, 'reddit', { enabled: false })
    expect(styleView('reddit', now + 8 * 86_400_000).refreshSuggested).toBe(false)
    updateStyle(user, 'reddit', { enabled: true })
    saveStyle(db(), 'reddit', { platform_read_at: Date.now() - 5 * 86_400_000 })
    expect(styleView('reddit').refreshSuggested).toBe(false)
    expect(styleView('reddit').lastRead).toBeUndefined()
    removeStyle(user, 'reddit')
    expect([getStyle(db(), 'reddit'), styleSamples(db(), 'reddit').length]).toEqual([undefined, 0])
  })

  it('never learns from replies and posts made in the app (often AI drafts); a style learned from them earlier is not used', async () => {
    const insert = db().prepare("INSERT INTO comments (id, user_id, platform, post_url, text, status, created_at, posted_at) VALUES (?, 'ann', 'x', 'https://x.com/a/status/1', ?, 'posted', 1, 1)")
    SAMPLES.forEach((t, i) => insert.run(`c${i}`, t))
    const r = await learnStyle(user, 'x')
    if (!r.ok) throw new Error(r.error)
    expect([r.value.samples, r.value.describedAt, r.value.available]).toEqual([0, null, { platform: 0, pasted: 0 }])
    // Learned before this rule from 6 app replies: kept, but not used, and the card says why.
    saveStyle(db(), 'x', { samples: 6, description: 'Writes like the AI.', described_at: 1 })
    expect(draftStyle('x')).toBeNull()
    expect(styleView('x').note).toMatch(/learned from replies posted through the app.*Learn from X or paste/)
    // The app's replies still count for the copy check.
    expect(copyWarning('x', "Honestly, we've tried this. It didn't scale for us.")).toMatch(/repeats words/)
  })

  it('learns from the newest 10 posts and 10 comments at most', async () => {
    const many = Array.from({ length: 14 }, (_, i) => `${SAMPLES[i % SAMPLES.length]} Entry ${i}.`)
    addPastedSamples(user, 'reddit', many.join('\n\n'))
    const r = await learnStyle(user, 'reddit')
    expect(r.ok && [r.value.samples, r.value.available.pasted]).toEqual([10, 14])     // pasted count as comments
  })

  it('a learn that ends with too little of their own writing clears an old description', async () => {
    saveStyle(db(), 'linkedin', { samples: 5, description: 'Writes like the AI.', style_words: '["essentially"]', described_at: 1 })
    const r = await learnStyle(user, 'linkedin')
    expect(r.ok && [r.value.description, r.value.styleWords, r.value.describedAt, r.value.samples]).toEqual(['', [], null, 0])
  })
})
