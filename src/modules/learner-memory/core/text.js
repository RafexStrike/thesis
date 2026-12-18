const STOP_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "but", "by", "for", "from", "had", "has", "have",
  "he", "her", "his", "i", "if", "in", "into", "is", "it", "its", "me", "my", "of", "on", "or",
  "our", "she", "so", "that", "the", "their", "them", "there", "they", "this", "to", "was", "we",
  "were", "what", "when", "where", "which", "who", "will", "with", "you", "your", "do", "does", "did",
]);

/** @param {string} value */
export function normalizeText(value) {
  return String(value ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}_]+/gu, " ").trim();
}

/** @param {string} value */
export function tokenize(value) {
  return normalizeText(value)
    .split(/\s+/)
    .filter((token) => token.length > 1 && !STOP_WORDS.has(token));
}

/** @param {string} left @param {string} right */
export function jaccardSimilarity(left, right) {
  const a = new Set(tokenize(left));
  const b = new Set(tokenize(right));
  if (a.size === 0 || b.size === 0) return 0;
  let intersection = 0;
  for (const token of a) if (b.has(token)) intersection += 1;
  return intersection / (a.size + b.size - intersection);
}

/** @param {string} value */
export function normalizeConceptKey(value) {
  return normalizeText(value).replace(/\s+/g, " ");
}
