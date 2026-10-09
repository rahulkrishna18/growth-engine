// Saving reports where the person chooses. The PDF is the report page
// (report-files.ts) printed by Chromium in a hidden window with JavaScript
// off; no PDF library.
import { app, BrowserWindow, dialog } from 'electron'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Report, ReportFormat, Result } from '@shared/types'
import { reportCsv, reportFileName, reportHtml } from './report-files'

async function htmlToPdf(html: string): Promise<Buffer> {
  const dir = mkdtempSync(join(app.getPath('temp'), 'jsd-report-'))
  const file = join(dir, 'report.html')
  writeFileSync(file, html, { mode: 0o600 })
  const win = new BrowserWindow({
    show: false, width: 900, height: 1200,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false, partition: 'jsd-report', spellcheck: false },
  })
  try {
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    win.webContents.on('will-navigate', (e) => e.preventDefault())
    await win.loadFile(file)
    return await win.webContents.printToPDF({
      pageSize: 'A4', printBackground: true, displayHeaderFooter: true, margins: { top: 0.45, bottom: 0.55, left: 0.45, right: 0.45 },
      headerTemplate: '<span></span>',
      footerTemplate: '<div style="font: 8px -apple-system, Arial; color: #888; width: 100%; text-align: center;">Growth Engine report · <span class="pageNumber"></span> / <span class="totalPages"></span></div>',
    })
  } finally {
    win.destroy()
    rmSync(dir, { recursive: true, force: true })
  }
}

export async function saveReport(win: BrowserWindow | null, report: Report, format: ReportFormat): Promise<Result<{ path: string }>> {
  const options = {
    title: 'Save report', defaultPath: join(app.getPath('downloads'), reportFileName(report, format)),
    filters: [format === 'csv' ? { name: 'CSV (Excel, Numbers)', extensions: ['csv'] } : { name: 'PDF', extensions: ['pdf'] }],
  }
  const chosen = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
  if (chosen.canceled || !chosen.filePath) return { ok: false, error: 'Not saved.', code: 'CANCELLED' }
  try {
    writeFileSync(chosen.filePath, format === 'csv' ? Buffer.from(reportCsv(report), 'utf8') : await htmlToPdf(reportHtml(report)))
  } catch (e) {
    return { ok: false, error: `The report could not be saved: ${(e as Error).message}` }
  }
  return { ok: true, value: { path: chosen.filePath } }
}
