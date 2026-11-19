function normalizeText(value) {
  return String(value || '')
    .normalize('NFKC')
    .toLocaleLowerCase()
    .replace(/[\p{Pd}_/\\]+/gu, ' ')
    .replace(/[^\p{L}\p{N}+#]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function containsKeyword(text, keyword) {
  const haystack = ` ${normalizeText(text)} `;
  const needle = normalizeText(keyword);
  if (!needle) return false;
  return keywordForms(needle).some((form) => haystack.includes(` ${form} `));
}

// Singular and plural of the last word count as the same keyword: "coding
// agent" also matches "coding agents", "companies" also matches "company".
// Words that only look plural ("news", "business", "analysis") keep their form.
const NOT_PLURAL = new Set(['news', 'series', 'species', 'physics', 'economics', 'mathematics', 'politics', 'ethics', 'logistics', 'always', 'perhaps', 'across', 'towards', 'this', 'thus', 'yes', 'new']);
function keywordForms(needle) {
  const at = needle.lastIndexOf(' ') + 1;
  const head = needle.slice(0, at);
  const word = needle.slice(at);
  const forms = new Set([word]);
  if (/^[\p{L}]{3,}$/u.test(word) && !NOT_PLURAL.has(word)) {
    // the other form: plural to singular, or singular to plural
    if (/[^aeiou]ies$/.test(word) && word.length > 4) forms.add(`${word.slice(0, -3)}y`);
    else if (/(ss|x|z|ch|sh)es$/.test(word)) forms.add(word.slice(0, -2));
    else if (/ss$/.test(word)) forms.add(`${word}es`);
    else if (/s$/.test(word)) { if (word.length > 3 && !/(us|sis|xis)$/.test(word)) forms.add(word.slice(0, -1)); }
    else if (/[^aeiou]y$/.test(word)) forms.add(`${word.slice(0, -1)}ies`);
    else if (/(x|z|ch|sh)$/.test(word)) forms.add(`${word}es`);
    else forms.add(`${word}s`);
  }
  return [...forms].map((form) => head + form);
}

function strictRelevance(postText, config) {
  const post = normalizeText(postText);
  if (!post || !config) {
    return { eligible: false, reason: 'No valid discovery configuration was supplied.' };
  }

  const excludes = Array.isArray(config.excludeKeywords) ? config.excludeKeywords : [];
  const excludedBy = excludes.find((keyword) => containsKeyword(post, keyword));
  if (excludedBy) {
    return { eligible: false, reason: `Matches excluded keyword "${excludedBy}".` };
  }

  const groups = Array.isArray(config.requiredKeywordGroups)
    ? config.requiredKeywordGroups.filter((group) => Array.isArray(group) && group.length)
    : [];
  // AI match (T17): only leave-out words remove a post; the AI scores the rest
  // against the product, so words the keyword boxes miss are not a reason to drop it.
  if (config.matchingMode === 'ai') {
    return { eligible: true, reason: '', priorityMatches: groups.flat().filter((keyword) => containsKeyword(post, keyword)) };
  }
  if (!groups.length) {
    return { eligible: false, reason: 'No required keyword groups are configured.' };
  }

  // High-recall mode keeps the first group as the required topic signal. Any
  // later groups raise a candidate's priority but do not discard posts whose
  // wording uses an unexpected cost, usage, quality, or delivery term.
  const requiredGroups = config.matchingMode === 'high_recall' ? groups.slice(0, 1) : groups;
  for (let index = 0; index < requiredGroups.length; index += 1) {
    if (!requiredGroups[index].some((keyword) => containsKeyword(post, keyword))) {
      return { eligible: false, reason: `Missing required keyword match from group ${index + 1}.` };
    }
  }
  const priorityMatches = groups.slice(requiredGroups.length).flat().filter((keyword) => containsKeyword(post, keyword));
  return { eligible: true, reason: '', priorityMatches };
}

module.exports = { normalizeText, containsKeyword, keywordForms, strictRelevance };
