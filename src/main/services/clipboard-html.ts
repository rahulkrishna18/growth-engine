// The HTML copy of a post or reply put on the clipboard next to the plain
// text. LinkedIn's and Reddit's editors flatten pasted plain text into one
// paragraph; with HTML they keep the layout: one paragraph per line and an
// empty paragraph for each blank line, as the person typed it.
const escape = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

export function textToHtml(text: string): string {
  return text.replace(/\r\n?/g, '\n').split('\n').map((line) => line.trim() ? `<p>${escape(line)}</p>` : '<p><br></p>').join('')
}
