// Report files as text: CSV (one row per action, UTF-8 with a byte-order
// mark so Excel reads it correctly, cells that a spreadsheet would run as a
// formula made plain text) and the HTML page that becomes the PDF (every
// value escaped; no scripts). No Electron here, so it is unit-tested directly.
import { MATCH_LABEL, PLATFORM_LABEL, matchLevel, type Report, type ReportCounts, type ReportFormat, type ReportGroup, type ReportRow } from '@shared/types'
import { ACTION_LABEL, COUNT_LABEL, PROMOTION_TEXT, STATUS_LABEL, dayKey, problemsText, rangeText, stamp } from '@shared/report-labels'

// ---- CSV ----
const CSV_COLUMNS: [string, (r: ReportRow) => string][] = [
  ['Date and time', (r) => stamp(r.at)],
  ['Action', (r) => ACTION_LABEL[r.action]],
  ['Status', (r) => STATUS_LABEL[r.status] || r.status],
  ['Platform', (r) => PLATFORM_LABEL[r.platform]],
  ['Project', (r) => r.projectName],
  ['Person', (r) => r.userName],
  ['Link', (r) => r.url],
  ['Title', (r) => r.title],
  ['Text', (r) => r.text],
  ['From an AI draft', (r) => (r.edited === null ? 'No' : 'Yes')],
  ['Edited before posting', (r) => (r.edited === null ? '' : r.edited ? 'Yes' : 'No')],
  ['AI draft', (r) => r.aiDraft],
  ['Why this comment / post', (r) => r.whyComment],
  ['Mention of the project', (r) => PROMOTION_TEXT[r.promotionType] || ''],
  ['Replied to: author', (r) => r.replyTo?.author || ''],
  ['Replied to: community', (r) => r.replyTo?.community || r.community],
  ['Replied to: title', (r) => r.replyTo?.title || ''],
  ['Replied to: text', (r) => r.replyTo?.text || ''],
  ['Replied to: posted', (r) => (r.replyTo?.postedAt ? `${r.replyTo.postedAtApprox ? 'about ' : ''}${stamp(r.replyTo.postedAt)}` : '')],
  ['Replied to: found', (r) => stamp(r.replyTo?.foundAt)],
  ['Replied to: match score', (r) => (r.match ? `${MATCH_LABEL[matchLevel(r.match.score)]} · ${r.match.score}` : '')],
  ['Replied to: why it matches', (r) => r.match?.why || ''],
  ['Last checked (Reddit)', (r) => stamp(r.checkedAt)],
  ['Error', (r) => r.error],
]
export function csvCell(value: string): string {
  // A leading = + - @ (or tab / carriage return) would be a formula in Excel or Numbers.
  const v = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v
}
export function reportCsv(report: Report): string {
  const lines = [CSV_COLUMNS.map(([h]) => csvCell(h)).join(',')]
  for (const r of report.rows) lines.push(CSV_COLUMNS.map(([, get]) => csvCell(get(r) || '')).join(','))
  return `﻿${lines.join('\r\n')}\r\n`
}

// ---- the page for the PDF ----
const esc = (s: string): string => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)
const link = (url: string): string => (/^https:\/\//i.test(url) ? `<a href="${esc(url)}">${esc(url)}</a>` : esc(url))
const clip = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n).trimEnd()}…` : s)
const KPIS: (keyof ReportCounts)[] = ['comments', 'posts', 'edits', 'deletes', 'fromAi', 'aiEdited', 'found', 'aiRequests']
const TABLE_COUNTS: (keyof ReportCounts)[] = ['comments', 'posts', 'edits', 'deletes', 'commentsFailed', 'postsFailed', 'postsRemoved', 'fromAi', 'found']
const label = (k: keyof ReportCounts): string => COUNT_LABEL.find(([key]) => key === k)![1]

function table(title: string, groups: ReportGroup[]): string {
  if (!groups.length) return ''
  return `<h2>${esc(title)}</h2><table><thead><tr><th></th>${TABLE_COUNTS.map((k) => `<th>${esc(label(k))}</th>`).join('')}</tr></thead><tbody>${
    groups.map((g) => `<tr><td>${esc(g.label)}</td>${TABLE_COUNTS.map((k) => `<td class="n">${g.counts[k] || ''}</td>`).join('')}</tr>`).join('')}</tbody></table>`
}
function entry(r: ReportRow): string {
  const status = STATUS_LABEL[r.status] || r.status
  const parts = [`<div class="head"><b>${esc(ACTION_LABEL[r.action])}</b> · ${esc(PLATFORM_LABEL[r.platform])} · ${esc(r.projectName)} · ${esc(r.userName)}<span class="when">${esc(stamp(r.at))}</span></div>`,
    `<div class="meta"><span class="st ${r.ok ? 'ok' : 'bad'}">${esc(status)}</span>${r.edited === null ? '' : r.edited ? ' <span class="st">AI draft, edited</span>' : ' <span class="st">AI draft, as written</span>'}${r.promotionType ? ` <span class="st">${esc(PROMOTION_TEXT[r.promotionType] || r.promotionType)}</span>` : ''}</div>`]
  if (r.url) parts.push(`<div class="url">${link(r.url)}</div>`)
  if (r.replyTo) parts.push(`<div class="q"><div class="lbl">Replied to ${esc(r.replyTo.author || 'a post')}${r.replyTo.community ? ` in r/${esc(r.replyTo.community)}` : ''}${r.replyTo.postedAt ? `, posted ${r.replyTo.postedAtApprox ? 'about ' : ''}${esc(stamp(r.replyTo.postedAt))}` : ''}</div>${r.replyTo.title ? `<b>${esc(r.replyTo.title)}</b><br>` : ''}${esc(clip(r.replyTo.text, 600))}</div>`)
  if (r.match) parts.push(`<div class="ai"><span class="lbl">${esc(MATCH_LABEL[matchLevel(r.match.score)])} · ${r.match.score}</span>${r.match.why ? ` Why it matches: ${esc(r.match.why)}` : ''}</div>`)
  if (r.title) parts.push(`<div class="title">${esc(r.title)}${r.community ? ` <span class="lbl">r/${esc(r.community)}</span>` : ''}</div>`)
  if (r.text) parts.push(`<div class="text"><span class="lbl">${r.action === 'comment' ? 'Comment' : r.action === 'post_edited' ? 'New text' : 'Text'}</span>${esc(clip(r.text, 3000))}</div>`)
  if (r.edited && r.aiDraft) parts.push(`<div class="draft"><div class="lbl">The AI draft it started from</div>${esc(clip(r.aiDraft, 1500))}</div>`)
  if (r.whyComment) parts.push(`<div class="ai"><span class="lbl">${r.action === 'comment' ? 'Why this comment?' : 'Why the AI wrote it this way'}</span> ${esc(r.whyComment)}</div>`)
  if (r.error && !r.ok) parts.push(`<div class="err">${esc(r.error)}</div>`)
  return `<div class="entry">${parts.join('')}</div>`
}
export function reportHtml(report: Report): string {
  const t = report.totals
  const kpis = KPIS.map((k) => `<div class="kpi"><div class="v">${t[k]}</div><div class="k">${esc(label(k))}</div></div>`).join('')
  const issues = problemsText(t)
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Growth Engine report</title><style>
@page { size: A4; }
* { box-sizing: border-box; }
body { font: 10px/1.45 -apple-system, "Helvetica Neue", Arial, sans-serif; color: #18181b; margin: 0; }
h1 { font-size: 18px; margin: 0 0 2px; } h2 { font-size: 12px; margin: 18px 0 6px; }
.sub { color: #52525b; } .small { color: #71717a; font-size: 9px; }
.kpis { display: grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin-top: 12px; }
.kpi { border: 1px solid #e4e4e7; border-radius: 6px; padding: 6px 8px; } .kpi .v { font-size: 16px; font-weight: 600; } .kpi .k { color: #52525b; font-size: 9px; }
table { width: 100%; border-collapse: collapse; font-size: 9px; } th, td { border-bottom: 1px solid #e4e4e7; padding: 3px 4px; text-align: left; vertical-align: bottom; }
th { color: #52525b; font-weight: 600; } td:first-child { white-space: nowrap; font-weight: 500; } td.n { text-align: right; font-variant-numeric: tabular-nums; } th:not(:first-child) { text-align: right; }
.entry { border: 1px solid #e4e4e7; border-radius: 6px; padding: 7px 9px; margin-bottom: 6px; break-inside: avoid; }
.head .when { float: right; color: #52525b; } .meta { margin: 3px 0; } .st { display: inline-block; border-radius: 4px; padding: 0 5px; background: #f4f4f5; color: #3f3f46; font-size: 8.5px; }
.st.ok { background: #ecfdf5; color: #047857; } .st.bad { background: #fef2f2; color: #b91c1c; }
.url { font-size: 8.5px; word-break: break-all; } .url a { color: #4f46e5; text-decoration: none; }
.q { margin-top: 4px; padding: 4px 7px; border-left: 2px solid #d4d4d8; color: #3f3f46; white-space: pre-wrap; }
.ai { margin-top: 4px; color: #3f3f46; } .lbl { color: #71717a; font-size: 8.5px; font-weight: 600; text-transform: uppercase; letter-spacing: .03em; margin-right: 3px; }
.title { margin-top: 5px; font-weight: 600; } .text { margin-top: 4px; white-space: pre-wrap; } .draft { margin-top: 4px; padding: 4px 7px; background: #f4f4f5; border-radius: 4px; white-space: pre-wrap; color: #3f3f46; }
.err { margin-top: 4px; color: #b91c1c; }
</style></head><body>
<h1>Growth Engine report</h1>
<div class="sub">${esc(rangeText(report.query.from, report.query.to))} · ${esc(report.scope)}</div>
<div class="small">Made ${esc(stamp(report.generatedAt))} by ${esc(report.generatedBy)}. Times are the local time of the computer that made the report; actions are listed by when they happened.</div>
<div class="kpis">${kpis}</div>
${issues ? `<p class="small">Also: ${esc(issues)}.</p>` : ''}
${table('By platform', report.byPlatform)}
${table('By project', report.byProject)}
${report.byUser.length > 1 ? table('By person', report.byUser) : ''}
${report.byDay.length > 1 ? table('By day', report.byDay) : ''}
<h2>Actions (${report.rows.length}${report.truncated ? `: the latest ones only; the CSV export lists all of them` : ''})</h2>
${report.rows.length ? report.rows.map(entry).join('\n') : '<p class="sub">Nothing was posted, edited or deleted in this range.</p>'}
</body></html>`
}

export function reportFileName(report: Report, format: ReportFormat): string {
  const a = dayKey(report.query.from)
  const b = dayKey(report.query.to - 1)
  return `Growth Engine report ${a === b ? a : `${a} to ${b}`}.${format}`
}
