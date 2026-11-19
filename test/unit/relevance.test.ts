import { createRequire } from 'node:module'
import { describe, expect, it } from 'vitest'
import { leftOut } from '../../src/shared/normalize'

const require = createRequire(import.meta.url)
const { containsKeyword, keywordForms, strictRelevance } = require('../../automation/vendor/relevance.js')
const { strict, trackEligibility } = require('../../automation/vendor/browser.js')

describe('keyword matching', () => {
  it('treats singular and plural of the last word as the same keyword', () => {
    expect(containsKeyword('We run three coding agents a day', 'coding agent')).toBe(true)
    expect(containsKeyword('One coding agent is enough', 'coding agents')).toBe(true)
    expect(containsKeyword('Small companies struggle', 'company')).toBe(true)
    expect(containsKeyword('One company struggles', 'companies')).toBe(true)
    expect(containsKeyword('Two inboxes', 'inbox')).toBe(true)
    expect(containsKeyword('Our processes', 'process')).toBe(true)
    expect(containsKeyword('public APIs', 'API')).toBe(true)
    expect(containsKeyword('AI-coding tools', 'ai coding tool')).toBe(true)
  })
  it('stays whole-word and leaves words that only look plural alone', () => {
    expect(containsKeyword('latest news', 'new')).toBe(false)
    expect(containsKeyword('a new release', 'news')).toBe(false)
    expect(keywordForms('analysis')).toEqual(['analysis'])
    expect(keywordForms('business')).toEqual(['business', 'businesses'])
    expect(containsKeyword('codebase', 'code')).toBe(false)
  })
  it('applies to required groups and exclusions alike', () => {
    const product = { requiredKeywordGroups: [['coding agent'], ['context']], excludeKeywords: ['job opening'], matchingMode: 'strict' }
    expect(strictRelevance('Coding agents keep losing context', product).eligible).toBe(true)
    expect(strictRelevance('Coding agents and job openings', product).reason).toMatch(/excluded keyword/)
  })
})

describe('why posts were left out', () => {
  it('counts found, kept and the reason per post, once each', () => {
    const product = { requiredKeywordGroups: [['coding agent'], ['context', 'memory']], excludeKeywords: ['hiring'], matchingMode: 'strict' }
    const done = trackEligibility(product)
    const posts = [
      { url: 'a', title: 'Coding agents lose context', body: '' },
      { url: 'b', title: 'Coding agent tips', body: '' },
      { url: 'c', title: 'Context windows', body: '' },
      { url: 'd', title: 'Hiring a coding agent expert', body: 'memory' },
      { url: 'a', title: 'Coding agents lose context', body: '' },        // seen again on another phrase
    ]
    expect(posts.filter((p) => strict(p, product)).length).toBe(2)
    const tally = done()
    expect(tally.found).toBe(4)
    expect(tally.kept).toBe(1)
    expect(leftOut(tally)).toEqual({ total: 3, byBox: [1, 1], excluded: 1, other: 0 })
  })
  it('keeps separate runs apart', () => {
    const a = { requiredKeywordGroups: [['x']], excludeKeywords: [], matchingMode: 'strict' }
    const b = { requiredKeywordGroups: [['y']], excludeKeywords: [], matchingMode: 'strict' }
    const doneA = trackEligibility(a), doneB = trackEligibility(b)
    strict({ url: '1', title: 'x', body: '' }, a)
    strict({ url: '1', title: 'x', body: '' }, b)
    expect(doneA()).toMatchObject({ found: 1, kept: 1 })
    expect(doneB()).toMatchObject({ found: 1, kept: 0 })
  })
})

describe('AI match (T17)', () => {
  it('keeps every post whatever words it uses; only leave-out words remove one; box words are still noted', () => {
    const product = { requiredKeywordGroups: [['NER', 'named entity recognition'], ['on-prem']], excludeKeywords: ['hiring'], matchingMode: 'ai' }
    expect(strictRelevance('Pulling company names out of contracts, any tool for that?', product)).toEqual({ eligible: true, reason: '', priorityMatches: [] })
    expect(strictRelevance('NER that runs on-prem?', product)).toMatchObject({ eligible: true, priorityMatches: ['NER', 'on-prem'] })
    expect(strictRelevance('We are hiring an NER engineer', product)).toMatchObject({ eligible: false, reason: 'Matches excluded keyword "hiring".' })
    expect(strictRelevance('No boxes needed', { requiredKeywordGroups: [], excludeKeywords: [], matchingMode: 'ai' }).eligible).toBe(true)
    const done = trackEligibility(product)
    for (const [url, title] of [['1', 'Tagging people and places in text'], ['2', 'NER on a CPU'], ['3', 'hiring now']]) strict({ url, title, body: '' }, product)
    expect(leftOut(done())).toEqual({ total: 1, byBox: [], excluded: 1, other: 0 })
  })
})
