// A person's English writing style, measured on this Mac with plain counting
// (no AI): sentence length, contractions, spelling, punctuation and the like.
// Only how they write, never what about. Also the copy check: a draft must not
// share a run of words with anything they wrote before.

export interface StyleStats {
  samples: number                 // English posts and comments measured
  wordsPerItem: number            // average length
  wordsPerSentence: number
  shortSentences: number          // share of sentences under 8 words (0..1)
  contractions: number            // per 100 words ("don't", "it's")
  spelling: 'british' | 'american' | 'mixed' | 'unknown'
  questions: number               // per item
  exclamations: number            // per item
  firstPerson: { i: number; we: number; you: number }   // per 100 words
  emoji: number                   // per item
  dashes: number                  // em and en dashes per item
  lowercaseStarts: number         // share of items that start in lower case
  lineBreaks: number              // per item
}

const WORD = /[A-Za-z]+(?:['’][A-Za-z]+)*/g
const wordsOf = (s: string): string[] => s.match(WORD) || []

// English: mostly Latin letters, and enough of the commonest English words.
const COMMON = new Set('the a an and or but of to in on for with is are was were be been it this that i you we they he she my our your not have has do does at as by from so if just can will would'.split(' '))
export function isEnglish(text: string): boolean {
  const letters = text.match(/\p{L}/gu) || []
  if (letters.length < 20) return false
  const latin = letters.filter((c) => /[A-Za-z]/.test(c)).length
  if (latin / letters.length < 0.9) return false
  const words = wordsOf(text).map((w) => w.toLowerCase())
  return words.length > 0 && words.filter((w) => COMMON.has(w)).length / words.length >= 0.15
}

// British and American forms of the same words.
const SPELLING: [RegExp, RegExp][] = [
  [/\b\w+is(e|es|ed|ing|ation)\b/gi, /\b\w+iz(e|es|ed|ing|ation)\b/gi],
  [/\b(colour|favour|behaviour|honour|labour|neighbour|flavour)s?\b/gi, /\b(color|favor|behavior|honor|labor|neighbor|flavor)s?\b/gi],
  [/\b(centre|theatre|metre|fibre)s?\b/gi, /\b(center|theater|meter|fiber)s?\b/gi],
  [/\banalys(e|es|ed|ing)\b/gi, /\banalyz(e|es|ed|ing)\b/gi],
  [/\b(travelled|travelling|cancelled|cancelling|modelling|labelled)\b/gi, /\b(traveled|traveling|canceled|canceling|modeling|labeled)\b/gi],
  [/\b(licence|defence|offence)\b/gi, /\b(license|defense|offense)\b/gi],
]
// "-ise" words that are the same in both (not a spelling sign).
const ISE_BOTH = /\b(advise|advertise|arise|compromise|comprise|concise|demise|despise|devise|disguise|enterprise|excise|exercise|expertise|franchise|merchandise|noise|otherwise|precise|premise|promise|raise|revise|rise|supervise|surmise|surprise|televise|wise|praise|paradise|cruise|bruise|chemise|treatise|improvise|incise|reprise|apprise)(s|d|ing)?\b/i

function spellingOf(texts: string[]): StyleStats['spelling'] {
  let british = 0, american = 0
  for (const t of texts) {
    for (const [b, a] of SPELLING) {
      british += (t.match(b) || []).filter((w) => !ISE_BOTH.test(w)).length
      american += (t.match(a) || []).length
    }
  }
  if (british + american < 2) return 'unknown'
  if (british >= 3 * american) return 'british'
  if (american >= 3 * british) return 'american'
  return 'mixed'
}

const round = (n: number, d = 1): number => Math.round(n * 10 ** d) / 10 ** d
const sentencesOf = (t: string): string[] => t.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter((s) => wordsOf(s).length > 0)

export function styleStats(texts: string[]): StyleStats {
  const items = texts.filter(isEnglish)
  const n = items.length || 1
  const words = items.flatMap(wordsOf)
  const per100 = (count: number): number => (words.length ? round((100 * count) / words.length) : 0)
  const sentences = items.flatMap(sentencesOf)
  const lower = words.map((w) => w.toLowerCase())
  const count = (re: RegExp): number => items.reduce((sum, t) => sum + (t.match(re) || []).length, 0)
  return {
    samples: items.length,
    wordsPerItem: round(words.length / n, 0),
    wordsPerSentence: sentences.length ? round(words.length / sentences.length) : 0,
    shortSentences: sentences.length ? round(sentences.filter((s) => wordsOf(s).length < 8).length / sentences.length, 2) : 0,
    contractions: per100(words.filter((w) => /['’](t|s|re|ve|ll|d|m)$/i.test(w)).length),
    spelling: spellingOf(items),
    questions: round(count(/\?/g) / n),
    exclamations: round(count(/!/g) / n),
    firstPerson: { i: per100(lower.filter((w) => w === 'i' || w.startsWith("i'") || w.startsWith('i’')).length), we: per100(lower.filter((w) => w === 'we' || w === 'our' || w === 'us').length), you: per100(lower.filter((w) => w === 'you' || w === 'your').length) },
    emoji: round(count(/\p{Extended_Pictographic}/gu) / n),
    dashes: round(count(/[—–]/g) / n),
    lowercaseStarts: round(items.filter((t) => /^[a-z]/.test(t.trim())).length / n, 2),
    lineBreaks: round(count(/\n/g) / n),
  }
}

// The measurements as short lines, for the person and for the AI.
export function statsLines(s: StyleStats): string[] {
  if (!s.samples) return []
  const often = (x: number, rare: string, some: string, lots: string): string => (x < 0.15 ? rare : x < 0.6 ? some : lots)
  return [
    `Usually about ${s.wordsPerItem} words; sentences average ${s.wordsPerSentence} words${s.shortSentences >= 0.4 ? ', with many short ones' : ''}.`,
    s.contractions >= 2 ? 'Uses contractions often (don\'t, it\'s).' : s.contractions >= 0.5 ? 'Uses some contractions.' : 'Rarely uses contractions (do not, it is).',
    s.spelling === 'british' ? 'British spelling (organise, colour).' : s.spelling === 'american' ? 'American spelling (organize, color).' : s.spelling === 'mixed' ? 'Mixes British and American spelling.' : '',
    s.firstPerson.i >= 2 * Math.max(0.5, s.firstPerson.we) ? 'Writes as "I" more than "we".' : s.firstPerson.we >= 2 * Math.max(0.5, s.firstPerson.i) ? 'Writes as "we" more than "I".' : '',
    s.firstPerson.you >= 2 ? 'Speaks to the reader directly ("you").' : '',
    often(s.questions, 'Rarely asks questions.', 'Sometimes asks a question.', 'Often asks questions.'),
    often(s.exclamations, 'Rarely uses exclamation marks.', 'Sometimes uses exclamation marks.', 'Uses exclamation marks often.'),
    s.emoji >= 0.3 ? 'Uses emoji.' : '',
    s.dashes >= 0.3 ? 'Uses dashes.' : '',
    s.lowercaseStarts >= 0.4 ? 'Often starts in lower case.' : '',
    s.lineBreaks >= 1 ? 'Breaks text into short paragraphs or lines.' : '',
  ].filter(Boolean)
}

// ---- copy check ----
export const COPY_RUN = 6
const shingles = (text: string, n: number): string[] => {
  const w = wordsOf(text).map((x) => x.toLowerCase().replace(/’/g, "'"))
  const out: string[] = []
  for (let i = 0; i + n <= w.length; i += 1) out.push(w.slice(i, i + n).join(' '))
  return out
}
// The first run of COPY_RUN words the draft shares with any earlier text, or ''.
export function copiedRun(draft: string, earlier: string[], n = COPY_RUN): string {
  const mine = new Set(earlier.flatMap((t) => shingles(t, n)))
  return shingles(draft, n).find((s) => mine.has(s)) || ''
}

// A description with nothing of the earlier texts in it: sentences touched
// by a copied run (also one that runs across sentences) and quoted text of
// more than three words are taken out.
export function withoutCopies(description: string, earlier: string[], n = COPY_RUN): string {
  const sentences = description.replace(/["“][^"”]*["”]/g, (q) => (wordsOf(q).length > 3 ? ' ' : q)).split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter(Boolean)
  const words: { w: string; s: number }[] = []
  sentences.forEach((s, i) => { for (const w of wordsOf(s)) words.push({ w: w.toLowerCase().replace(/’/g, "'"), s: i }) })
  const mine = new Set(earlier.flatMap((t) => shingles(t, n)))
  const drop = new Set<number>()
  for (let i = 0; i + n <= words.length; i += 1) {
    if (mine.has(words.slice(i, i + n).map((x) => x.w).join(' '))) for (let j = i; j < i + n; j += 1) drop.add(words[j].s)
  }
  return sentences.filter((s, i) => !drop.has(i) && wordsOf(s).length > 0).join(' ').replace(/\s{2,}/g, ' ')
}

// Style words from the AI: short connectors and fillers only, in lower case
// (at most three words; a capital letter other than "I" marks a name), never
// topic words.
export function cleanStyleWords(words: unknown): string[] {
  const list = Array.isArray(words) ? words : []
  const out: string[] = []
  for (const raw of list) {
    const w = String(raw || '').replace(/\s+/g, ' ').trim().replace(/^["'“”]+|["'“”]+$/g, '')
    if (!w || w.split(' ').length > 3 || w.length > 30 || /\d/.test(w)) continue
    if (/[A-Z]/.test(w.replace(/\bI\b/g, ''))) continue
    if (!out.some((x) => x.toLowerCase() === w.toLowerCase())) out.push(w)
  }
  return out.slice(0, 15)
}
