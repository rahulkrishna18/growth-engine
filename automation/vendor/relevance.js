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
  return haystack.includes(` ${needle} `);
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

module.exports = { normalizeText, containsKeyword, strictRelevance };
