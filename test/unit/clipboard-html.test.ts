// The HTML copy put on the clipboard: paragraphs and blank lines kept, text escaped.
import { describe, expect, it } from 'vitest'
import { textToHtml } from '../../src/main/services/clipboard-html'

describe('clipboard HTML', () => {
  it('one paragraph per line and an empty paragraph for each blank line', () => {
    expect(textToHtml('First line\nSecond line\n\nNew paragraph')).toBe('<p>First line</p><p>Second line</p><p><br></p><p>New paragraph</p>')
  })
  it('Windows line ends and HTML characters', () => {
    expect(textToHtml('a < b & c\r\n\r\n<script>')).toBe('<p>a &lt; b &amp; c</p><p><br></p><p>&lt;script&gt;</p>')
  })
})
