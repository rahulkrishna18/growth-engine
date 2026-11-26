// AI project setup: read the product's website (site-reader.ts) or its
// documents (documents.ts), one or the other so two products are never mixed,
// then one AI call fills in the project's fields.
// The result goes back to the editor for the person to review and edit;
// nothing is saved here.
import { MAX_SEARCH_PHRASES, NEW_PROJECT_FILTERS, PLATFORMS, PLATFORM_LABEL, type MatchingMode, type PhraseRequest, type Platform, type ProjectInput, type ProjectSetupProgress, type ProjectSetupResult, type PublicUser, type Result } from '@shared/types'
import { db } from '../../db'
import { logActivity } from '../../db/repos/activity'
import { emptyPlatform } from '../../db/repos/projects'
import { cleanProjectInput, cleanStrings } from '../projects'
import { readPickedDocuments, type DocumentText } from '../documents'
import { readSite } from '../site-reader'
import { AiError, runAi } from './client'
import { aiStatusBase } from './config'
import { PHRASES_SCHEMA, PHRASES_SYSTEM, SETUP_SCHEMA, SETUP_SYSTEM, X_PHRASE_WORDS, phrasesPrompt, setupPrompt, type SetupSite } from './prompts'
import { tidy } from './text'

interface SetupOut {
  name: string; description: string; context: string; brandRules: string; matchingMode: MatchingMode
  requiredKeywordGroups: string[][]; excludeKeywords: string[]; searchPhrases: Record<Platform, string[]>
  notes: ProjectSetupResult['notes']; gaps: string[]
}

const running = new Map<string, AbortController>() // one setup per person at a time
const CANCELLED = { ok: false as const, error: 'Stopped.', code: 'CANCELLED' }

// url or documentIds (from pickDocuments): one of them, not both.
export async function setupFromWebsite(user: PublicUser, url: string, progress: (p: ProjectSetupProgress | null) => void, documentIds: string[] = []): Promise<Result<ProjectSetupResult>> {
  if (!aiStatusBase().configured) return { ok: false, error: 'AI is not set up yet. An administrator can add the API key in Settings → AI.', code: 'AI_NOT_CONFIGURED' }
  if (!url.trim() && !documentIds.length) return { ok: false, error: 'Enter the product website, or add product documents.' }
  if (url.trim() && documentIds.length) return { ok: false, error: 'Use the website or documents, not both: set up from one source so two products are never mixed.', code: 'BAD_INPUT' }
  if (running.has(user.id)) return { ok: false, error: 'A setup is already running. Wait for it, or stop it first.' }
  const control = new AbortController()
  running.set(user.id, control)
  try {
    let site: SetupSite | null = null
    if (url.trim()) {
      progress({ stage: 'reading', pages: 0 })
      const read = await readSite(url, { signal: control.signal, onPage: (page, n) => progress({ stage: 'reading', pages: n, current: page.url }) })
      if (!read.ok) return read
      site = read.value
      if (control.signal.aborted) return CANCELLED
    }
    const pages = site?.pages.length ?? 0
    let documents: DocumentText[] = []
    if (documentIds.length) {
      progress({ stage: 'documents', pages, documents: documentIds.length })
      const docs = await readPickedDocuments(user.id, documentIds)
      if (!docs.ok) return docs
      documents = docs.value
      if (control.signal.aborted) return CANCELLED
    }
    progress({ stage: 'analysing', pages, documents: documents.length })
    const r = await runAi<SetupOut>({ kind: 'project_setup', user, projectId: null, system: SETUP_SYSTEM, prompt: setupPrompt(site, documents), schema: SETUP_SCHEMA, effort: 'medium' })
    if (control.signal.aborted) return CANCELLED
    const source = site ? new URL(site.url).hostname.replace(/^www\./, '') : documents[0].name.replace(/\.[a-z]+$/i, '')
    const clean = cleanProjectInput(toInput(r.data, source))
    if (!clean.ok) return clean
    logActivity(db(), { userId: user.id, userName: user.name, action: 'project_ai_setup', detail: [site && source, documents.length && `${documents.length} ${documents.length === 1 ? 'document' : 'documents'}`].filter(Boolean).join(' + ') })
    const d = r.data
    return {
      ok: true,
      value: {
        input: clean.value, url: site?.url ?? '', pages: site ? site.pages.map((p) => ({ url: p.url, title: p.title })) : [],
        documents: documents.map((doc) => ({ name: doc.name, truncated: doc.truncated })),
        notes: { context: tidy(d.notes?.context ?? ''), keywords: tidy(d.notes?.keywords ?? ''), searchPhrases: tidy(d.notes?.searchPhrases ?? ''), brandRules: tidy(d.notes?.brandRules ?? '') },
        gaps: cleanStrings(Array.isArray(d.gaps) ? d.gaps : [], 12),
      },
    }
  } catch (e) {
    return e instanceof AiError ? { ok: false, error: e.message, code: e.code } : { ok: false, error: String((e as Error)?.message || e) }
  } finally {
    running.delete(user.id)
    progress(null)
  }
}

export function cancelSetup(user: PublicUser): void { running.get(user.id)?.abort() }

// The AI's answer as editor input: every platform with phrases is searched;
// filters and automatic suggestions keep their defaults.
function toInput(d: SetupOut, fallbackName: string): Partial<ProjectInput> {
  const platforms = Object.fromEntries(PLATFORMS.map((p) => {
    const queries = cleanStrings(d.searchPhrases?.[p] ?? [], MAX_SEARCH_PHRASES)
    return [p, { ...emptyPlatform(p), enabled: queries.length > 0, searchQueries: queries, filters: { ...NEW_PROJECT_FILTERS[p] } }]
  })) as ProjectInput['platforms']
  return {
    name: tidy(d.name || '').slice(0, 120) || fallbackName,
    description: d.description, context: d.context, brandRules: d.brandRules, matchingMode: 'ai', // T17: the AI's score decides, not the keyword boxes
    requiredKeywordGroups: (Array.isArray(d.requiredKeywordGroups) ? d.requiredKeywordGroups : []).slice(0, 2), // the editor has two boxes
    excludeKeywords: d.excludeKeywords, autoGenerate: false, webSearch: true, platforms,
  }
}

// Reshuffle (T19): a fresh set of search phrases for one platform, from the
// project as the editor holds it. Phrases the team has now, and phrases longer
// than a short search (3 words on X), are dropped; the editor shows the rest for review.
const MAX_PHRASE_WORDS = 5
export async function suggestPhrases(user: PublicUser, req: PhraseRequest): Promise<Result<string[]>> {
  if (!aiStatusBase().configured) return { ok: false, error: 'AI is not set up yet, so it cannot suggest phrases.', code: 'AI_NOT_CONFIGURED' }
  if (!PLATFORMS.includes(req.platform)) return { ok: false, error: 'Unknown platform.' }
  const name = tidy(req.name).slice(0, 120); const description = tidy(req.description); const context = tidy(req.context)
  if (!description && !context) return { ok: false, error: 'Add a description or context first, so the AI knows what the project is about.' }
  const current = cleanStrings(req.current, MAX_SEARCH_PHRASES)
  try {
    const r = await runAi<{ phrases: unknown }>({ kind: 'search_phrases', user, projectId: req.projectId || null, effort: 'low', system: PHRASES_SYSTEM, prompt: phrasesPrompt({ platform: PLATFORM_LABEL[req.platform], name, description, context, current, count: MAX_SEARCH_PHRASES }), schema: PHRASES_SCHEMA })
    const had = new Set(current.map((q) => q.toLowerCase()))
    const maxWords = req.platform === 'x' ? X_PHRASE_WORDS : MAX_PHRASE_WORDS
    const phrases = cleanStrings(Array.isArray(r.data.phrases) ? r.data.phrases : [], 20)
      .map((q) => q.replace(/^["']|["']$/g, '').trim())
      .filter((q) => q && q.split(/\s+/).length <= maxWords && !had.has(q.toLowerCase()))
    const fresh = [...new Map(phrases.map((q) => [q.toLowerCase(), q])).values()].slice(0, MAX_SEARCH_PHRASES)
    if (!fresh.length) return { ok: false, error: 'The AI did not suggest any new phrases. Try again.' }
    return { ok: true, value: fresh }
  } catch (e) {
    return e instanceof AiError ? { ok: false, error: e.message, code: e.code } : { ok: false, error: String((e as Error)?.message || e) }
  }
}
