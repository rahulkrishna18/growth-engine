// AI project setup: read the product's website (site-reader.ts) or its
// documents (documents.ts), one or the other so two products are never mixed,
// then one AI call fills in the project's fields.
// The result goes back to the editor for the person to review and edit;
// nothing is saved here.
import { MAX_SEARCH_PHRASES, NEW_PROJECT_FILTERS, PLATFORMS, type MatchingMode, type Platform, type ProjectInput, type ProjectSetupProgress, type ProjectSetupResult, type PublicUser, type Result } from '@shared/types'
import { db } from '../../db'
import { logActivity } from '../../db/repos/activity'
import { emptyPlatform } from '../../db/repos/projects'
import { cleanProjectInput, cleanStrings } from '../projects'
import { readPickedDocuments, type DocumentText } from '../documents'
import { readSite } from '../site-reader'
import { AiError, runAi } from './client'
import { aiStatusBase } from './config'
import { SETUP_SCHEMA, SETUP_SYSTEM, setupPrompt, type SetupSite } from './prompts'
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
    description: d.description, context: d.context, brandRules: d.brandRules, matchingMode: d.matchingMode,
    requiredKeywordGroups: (Array.isArray(d.requiredKeywordGroups) ? d.requiredKeywordGroups : []).slice(0, 2), // the editor has two boxes
    excludeKeywords: d.excludeKeywords, autoGenerate: false, platforms,
  }
}
