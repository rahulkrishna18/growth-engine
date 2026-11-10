// Product documents for AI project setup (PDF, DOCX, TXT or Markdown), next to
// or instead of the website. Only their text is used, in memory, for that one
// AI request; nothing is kept. Files are chosen in the system file dialog and
// only those may be read: the window gets an ID per file, never a path.
import { randomUUID } from 'node:crypto'
import { readFile, stat } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { dialog, type BrowserWindow } from 'electron'
import type { PickedDocument, Result } from '@shared/types'

export const DOC_EXTENSIONS = ['pdf', 'docx', 'txt', 'md']
export const MAX_DOCS = 5
export const MAX_DOC_BYTES = 20 * 1024 * 1024
export const DOC_CHARS = 20_000         // per document
export const DOCS_TOTAL_CHARS = 40_000  // all documents together
const MAX_XML_BYTES = 30 * 1024 * 1024  // a DOCX's text part, unpacked

export interface DocumentText { name: string; text: string; truncated: boolean }

// ---- choosing files ----
const picked = new Map<string, Map<string, { path: string; name: string }>>()   // per person: ID → file

export async function pickDocuments(userId: string, win: BrowserWindow | null): Promise<PickedDocument[]> {
  const options = {
    title: 'Add product documents', buttonLabel: 'Add',
    properties: ['openFile', 'multiSelections'] as ('openFile' | 'multiSelections')[],
    filters: [{ name: 'Documents (PDF, Word, text)', extensions: DOC_EXTENSIONS }],
  }
  const r = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
  if (r.canceled) return []
  const mine = picked.get(userId) || new Map()
  picked.set(userId, mine)
  const out: PickedDocument[] = []
  for (const path of r.filePaths) {
    const size = await stat(path).then((s) => s.size, () => -1)
    const name = basename(path)
    const id = randomUUID()
    mine.set(id, { path, name })
    out.push({ id, name, size, error: documentError(name, size) || undefined })
  }
  return out
}

function documentError(name: string, size: number): string | null {
  if (!DOC_EXTENSIONS.includes(extname(name).slice(1).toLowerCase())) return 'Only PDF, DOCX, TXT and MD files can be read.'
  if (size < 0) return 'The file could not be opened.'
  if (size === 0) return 'The file is empty.'
  if (size > MAX_DOC_BYTES) return 'The file is larger than 20 MB.'
  return null
}

// The text of the chosen documents, each and all together capped.
export async function readPickedDocuments(userId: string, ids: string[]): Promise<Result<DocumentText[]>> {
  const mine = picked.get(userId)
  const unique = [...new Set(ids.map(String))]
  if (unique.length > MAX_DOCS) return { ok: false, error: `Add at most ${MAX_DOCS} documents.` }
  const out: DocumentText[] = []
  let room = DOCS_TOTAL_CHARS
  for (const id of unique) {
    const file = mine?.get(id)
    if (!file) return { ok: false, error: 'A document is no longer available. Add it again.' }
    const r = await readDocument(file.path)
    if (!r.ok) return { ok: false, error: `${file.name}: ${r.error}` }
    const cap = Math.min(DOC_CHARS, room)
    if (cap <= 200) break
    out.push({ name: file.name, text: r.value.slice(0, cap), truncated: r.value.length > cap })
    room -= Math.min(r.value.length, cap)
  }
  return { ok: true, value: out }
}

// ---- reading one file ----
export async function readDocument(path: string): Promise<Result<string>> {
  const name = basename(path)
  const size = await stat(path).then((s) => s.size, () => -1)
  const bad = documentError(name, size)
  if (bad) return { ok: false, error: bad }
  try {
    const buf = await readFile(path)
    const kind = extname(name).slice(1).toLowerCase()
    const text = tidyText(kind === 'pdf' ? await pdfText(buf) : kind === 'docx' ? docxText(buf) : plainText(buf))
    if (!text) return { ok: false, error: kind === 'pdf' ? 'No text found. A scanned PDF has only images of text; use one with selectable text.' : 'No text found.' }
    return { ok: true, value: text }
  } catch (e) {
    return { ok: false, error: (e as Error).message || 'The file could not be read.' }
  }
}

export function tidyText(text: string): string {
  return text.replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').replace(/ *\n */g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

function plainText(buf: Buffer): string {
  const text = buf.toString('utf8').replace(/^\uFEFF/, '')
  if (text.includes('\u0000')) throw new Error('This is not a text file.')
  return text
}

async function pdfText(buf: Buffer): Promise<string> {
  const { extractText, getDocumentProxy } = await import('unpdf')
  let pdf
  try { pdf = await getDocumentProxy(new Uint8Array(buf)) } catch (e) {
    throw new Error(/password/i.test(String((e as Error)?.message)) ? 'The PDF is password protected.' : 'This is not a readable PDF.')
  }
  try {
    const { text } = await extractText(pdf, { mergePages: false })
    return (text as string[]).join('\n\n')
  } finally { await pdf.cleanup().catch(() => {}) }
}

// A DOCX is a zip; its text is in word/document.xml: paragraphs (w:p), runs
// of text (w:t), tabs and line breaks. Deleted text and field codes are left out.
export function docxText(buf: Buffer): string {
  const xml = zipEntry(buf, 'word/document.xml')
  if (!xml) throw new Error('This is not a Word document (DOCX).')
  return decodeXml(xml.toString('utf8')
    .replace(/<w:(delText|instrText)\b[^>]*>[\s\S]*?<\/w:\1>/g, '')
    .replace(/<w:tab\/>/g, '\t').replace(/<w:(br|cr)\b[^>]*\/>/g, '\n')
    .replace(/<\/w:p>/g, '\n')
    .replace(/<[^>]+>/g, ''))
}

const decodeXml = (s: string): string => s.replace(/&(lt|gt|amp|quot|apos|#\d+|#x[0-9a-f]+);/gi, (_m, e: string) => {
  const named: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
  if (named[e.toLowerCase()]) return named[e.toLowerCase()]
  const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10)
  return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : ''
})

// One file from a zip, by its name (stored or deflated). Null when absent.
export function zipEntry(buf: Buffer, wanted: string): Buffer | null {
  // End of central directory: the last 22 bytes, or up to 64 KB further back with a comment.
  let end = -1
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i -= 1) if (buf.readUInt32LE(i) === 0x06054b50) { end = i; break }
  if (end < 0) return null
  const count = buf.readUInt16LE(end + 10)
  let p = buf.readUInt32LE(end + 16)
  for (let n = 0; n < count && p + 46 <= buf.length; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) return null
    const method = buf.readUInt16LE(p + 10)
    const size = buf.readUInt32LE(p + 20)
    const nameLen = buf.readUInt16LE(p + 28)
    const local = buf.readUInt32LE(p + 42)
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen)
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32)
    if (name !== wanted) continue
    if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) return null
    const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28)
    const data = buf.subarray(start, start + size)
    if (method === 0) return data
    if (method === 8) return inflateRawSync(data, { maxOutputLength: MAX_XML_BYTES })
    throw new Error('This Word document uses a packing method that cannot be read.')
  }
  return null
}
