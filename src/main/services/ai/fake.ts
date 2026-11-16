// Test mode (JSD_AI_FAKE=1, set only by the test scripts): answers in the
// right shape without calling any AI service, so tests cost nothing.
let n = 0
export function fakeAnswer(kind: string, prompt: string): unknown {
  n += 1
  // The angle the app asked for ("Take this angle: practical tip, meaning …").
  const LABELS: Record<string, string> = { 'direct answer': 'answer', 'own experience': 'experience', 'practical tip': 'practical_tip', counterpoint: 'counterpoint', 'a real question': 'question' }
  const angle = LABELS[(/Take this angle: ([^,]+), meaning/.exec(prompt)?.[1] || '').trim()] || 'answer'
  if (kind === 'project_setup') {
    // The name from the home page's title, else a document's first line; the
    // notes list every page title and document the prompt carried.
    const titles = [...prompt.matchAll(/<page url="[^"]*" title="([^"]*)">/g)].map((m) => m[1])
    const docs = [...prompt.matchAll(/<document name="([^"]*)"[^>]*>\n([^\n]*)/g)].map((m) => ({ name: m[1], first: m[2] }))
    return {
      name: (titles[0] || docs[0]?.first || 'Test product').split(/\s+[|·:]\s+|\s+-\s+/)[0],
      description: 'Test mode: a helpdesk for small support teams.',
      context: 'Who it is for: small support teams.\nWhat it does: shared inbox and suggested answers.\nTest mode: canned setup.',
      brandRules: 'Never name a customer or competitor.\nNever invent numbers or prices.',
      matchingMode: 'high_recall',
      requiredKeywordGroups: [['helpdesk', 'help desk', 'support desk'], ['backlog', 'slow replies', 'response time']],
      excludeKeywords: ['hiring', 'internship'],
      searchPhrases: { linkedin: ['support team backlog'], reddit: ['helpdesk for a small team', 'support backlog', 'shared inbox for support', 'helpdesk recommendation', 'support tickets piling up', 'slow support replies', 'best helpdesk 2026'], x: ['helpdesk backlog'] },
      notes: { context: `Test mode: read ${titles.length} pages: ${titles.join(' / ')}${docs.length ? `; ${docs.length} documents: ${docs.map((d) => d.name).join(' / ')}` : ''}`, keywords: 'Test mode: canned keywords.', searchPhrases: 'Test mode: canned phrases.', brandRules: 'Test mode: suggested defaults.' },
      gaps: ['Test mode: no pricing found.'],
    }
  }
  if (kind === 'style_profile') {
    // Counts the texts it was given; one sentence tries to slip in a quote, which the app must cut.
    const texts = [...prompt.matchAll(/<text>([\s\S]*?)<\/text>/g)].map((m) => m[1])
    const quote = (texts[0] || '').split(/\s+/).slice(0, 8).join(' ')
    return {
      description: `Test mode: style from ${texts.length} texts. Writes short, direct sentences and uses contractions. Says "${quote}" a lot.`,
      styleWords: ['honestly', 'that said', 'Salesforce', 'a bit', 'in my experience', 'a very long phrase here'],
      formality: 'casual',
    }
  }
  if (kind === 'news_topics') {
    return { topics: [{ topic: 'customer support AI', kind: 'industry' }, { topic: 'Zendesk', kind: 'players' }, { topic: 'AI agents', kind: 'trends' }, { topic: '"SaaS startups"', kind: 'audience' }, { topic: 'customer support AI', kind: 'industry' }, { topic: 'help desk software', kind: 'industry' }] }
  }
  if (kind === 'news_rank') {
    // Headlines mentioning support score high; the rest low.
    const items = [...prompt.matchAll(/<headline id="([^"]+)"[^>]*>([^<]*)<\/headline>/g)].map((m) => ({ id: m[1], title: m[2] }))
    return { items: items.map((i) => ({ id: i.id, relevance: /support|help ?desk|customer/i.test(i.title) ? 82 : 15, why: `Test mode: why "${i.title.slice(0, 30)}" matters.`, angle: 'Test mode: what small teams should take from it.' })) }
  }
  if (kind === 'post_draft') {
    const reddit = /Reddit post/.test(prompt)
    const news = /<headline>([^<]*)<\/headline>/.exec(prompt)
    const link = /Include this link once, where it fits: (\S+)/.exec(prompt)
    if (news) return {
      title: reddit ? `Test title about: ${news[1].slice(0, 60)}` : '',
      body: `Test news draft ${n} about: ${news[1]}. What it means for small teams. ${link ? link[1] : ''}`.trim(),
      why: 'Test mode: a news post.', claimsToCheck: [`The news: ${news[1]}`], promotionType: 'non_promotional',
    }
    return {
      title: reddit ? 'Test title: how do small teams keep support backlogs down?' : '',
      body: `Test draft ${n}. Small support teams fall behind when every agent answers the same question differently. One shared source of truth fixed that for many teams.`,
      why: 'Test mode: a canned draft in the right shape.',
      claimsToCheck: ['"many teams" is a general claim'],
      promotionType: 'non_promotional',
    }
  }
  const comment = kind === 'regenerate'
    ? `Test version ${n} (${angle}): split triage from answering, so the overnight queue is sorted before anyone starts replying.`
    : `Test reply ${n}: agreeing on one source of truth for answers usually helps more than adding another macro.`
  const base = { comment, whyComment: 'Test mode: canned reply that answers the post directly, with no mention of the project.', watchOut: '', promotionType: 'non_promotional', productFit: 'direct', angle: kind === 'regenerate' ? angle : 'answer', respondingTo: 'every agent answers the same questions differently' }
  if (kind === 'regenerate') return base
  return { ...base, summary: 'Test mode: the author describes a growing support backlog.', whyPost: 'Test mode: the post describes inconsistent answers across agents, which the project addresses.', fitStrength: 'strong', relevanceScore: 88 }
}
