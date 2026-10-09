// Test mode (JSD_AI_FAKE=1, set only by the test scripts): answers in the
// right shape without calling any AI service, so tests cost nothing.
let n = 0
export function fakeAnswer(kind: string, prompt: string): unknown {
  n += 1
  // The angle the app asked for ("Take this angle: practical tip, meaning …").
  const LABELS: Record<string, string> = { 'direct answer': 'answer', 'own experience': 'experience', 'practical tip': 'practical_tip', counterpoint: 'counterpoint', 'a real question': 'question' }
  const angle = LABELS[(/Take this angle: ([^,]+), meaning/.exec(prompt)?.[1] || '').trim()] || 'answer'
  if (kind === 'post_draft') {
    const reddit = /Reddit post/.test(prompt)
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
