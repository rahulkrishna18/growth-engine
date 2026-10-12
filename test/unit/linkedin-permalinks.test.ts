// LinkedIn search permalinks read from the page data (browser.js
// linkedInPermalinksFromPayload) instead of each card's Copy link menu. The
// payload shape is as observed on linkedin.com content search on 2026-10-09:
// a card's Send action has FEED_SOCIAL_ACTIONS_DISABLED<card key>, then
// about 2,000 characters later the post's postSlugUrl.
import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'

const require = createRequire(import.meta.url)
const { linkedInPermalinksFromPayload } = require('../../automation/vendor/browser.js') as { linkedInPermalinksFromPayload: (text: string) => Map<string, string> }

const KEY_A = 'G55ZfLn7v68XX6u_YiBr_Ap11ymfFr02294lFP98P-w'
const KEY_B = 'OCGNTumJR5r7vrmdMaIwZwWnfkDjFhuHRoe9IdTgxPw'
const URL_A = 'https://www.linkedin.com/posts/manishpareek_artificialintelligence-softwareengineering-ugcPost-7510256135543676928-5x4a'
const URL_B = 'https://www.linkedin.com/posts/yogita-jangra-973555204_ai-isnt-the-productivity-problem-using-share-7513605299941883904-Y3TZ'
const filler = (n: number): string => '{"$type":"proto.sdui.components.core.Text"},'.repeat(Math.ceil(n / 44))
const sendAction = (key: string, url: string): string =>
  `{"id":"FEED_SOCIAL_ACTIONS_DISABLED${key}"}${filler(1900)}"payload":{"actorName":"A","postSlugUrl":"${url}","currentUserNonIterableProfileId":"x"}`

describe('linkedInPermalinksFromPayload', () => {
  it('pairs each card key with the permalink in its Send action', () => {
    const map = linkedInPermalinksFromPayload(`{"id":"UpdateState${KEY_A}"}${sendAction(KEY_A, URL_A)}${filler(5000)}${sendAction(KEY_B, URL_B)}`)
    expect([...map]).toEqual([[KEY_A, URL_A], [KEY_B, URL_B]])
  })

  it('reads the escaped form inside the search page HTML', () => {
    const escaped = sendAction(KEY_A, URL_A).replace(/"/g, '\\"')
    expect(linkedInPermalinksFromPayload(`<script>self.__next_f.push([1,"${escaped}"])</script>`).get(KEY_A)).toBe(URL_A)
  })

  it('ignores a permalink too far from any card key', () => {
    const text = `{"id":"FEED_SOCIAL_ACTIONS_DISABLED${KEY_A}"}${filler(9000)}"postSlugUrl":"${URL_A}"`
    expect(linkedInPermalinksFromPayload(text).size).toBe(0)
  })

  it('drops a card whose key pairs with two different permalinks', () => {
    const map = linkedInPermalinksFromPayload(`${sendAction(KEY_A, URL_A)}${sendAction(KEY_A, URL_B)}`)
    expect(map.has(KEY_A)).toBe(false)
  })

  it('drops a permalink claimed by two cards', () => {
    const map = linkedInPermalinksFromPayload(`${sendAction(KEY_A, URL_A)}${sendAction(KEY_B, URL_A)}`)
    expect(map.size).toBe(0)
  })

  it('uses one key marker for one permalink only', () => {
    const map = linkedInPermalinksFromPayload(`${sendAction(KEY_A, URL_A)}"postSlugUrl":"${URL_B}"`)
    expect([...map]).toEqual([[KEY_A, URL_A]])
  })

  it('reads a group post, whose link is a feed/update URN', () => {
    const group = 'https://www.linkedin.com/feed/update/urn:li:groupPost:13656831-7514150870515707904'
    // The card key repeats in the card's other actions before the Send action.
    const repeated = `{"id":"FEED_SOCIAL_ACTIONS_DISABLED${KEY_A}"}${filler(3300)}`.repeat(3)
    expect(linkedInPermalinksFromPayload(`${repeated}${sendAction(KEY_A, group)}`).get(KEY_A)).toBe(group)
  })

  it('ignores anything that is not a LinkedIn post link', () => {
    const map = linkedInPermalinksFromPayload(sendAction(KEY_A, 'https://www.linkedin.com/posts/'))
    expect(map.size).toBe(0)
  })
})
