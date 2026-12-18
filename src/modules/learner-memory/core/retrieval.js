import { tokenize } from "./text.js";

/** @param {Array<{id:string,text:string}>} documents */
function buildIdf(documents) {
  const counts = new Map();
  for (const doc of documents) {
    for (const token of new Set(tokenize(doc.text))) counts.set(token, (counts.get(token) ?? 0) + 1);
  }
  const n = Math.max(1, documents.length);
  return new Map([...counts].map(([term, df]) => [term, Math.log(1 + (n - df + 0.5) / (df + 0.5))]));
}

/**
 * BM25 with short-document normalization. Used as the lexical base score.
 * @param {string} query
 * @param {Array<{id:string,text:string}>} documents
 */
export function bm25Scores(query, documents) {
  const queryTerms = [...new Set(tokenize(query))];
  const idf = buildIdf(documents);
  const lengths = documents.map((d) => tokenize(d.text).length);
  const avgLength = lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length);
  const k1 = 1.2;
  const b = 0.72;
  const scores = new Map();
  documents.forEach((doc, index) => {
    const terms = tokenize(doc.text);
    const tf = new Map();
    for (const term of terms) tf.set(term, (tf.get(term) ?? 0) + 1);
    let score = 0;
    for (const term of queryTerms) {
      const frequency = tf.get(term) ?? 0;
      if (!frequency) continue;
      const termIdf = idf.get(term) ?? 0;
      const denominator = frequency + k1 * (1 - b + b * (terms.length / Math.max(1, avgLength)));
      score += termIdf * ((frequency * (k1 + 1)) / denominator);
    }
    scores.set(doc.id, score);
  });
  const max = Math.max(0, ...scores.values());
  return new Map([...scores].map(([id, score]) => [id, max > 0 ? score / max : 0]));
}

/** @param {Array<{id:string,text:string,conceptKey?:string,features?:Record<string,number>,createdAt?:string|number,associations?:string[]}>} docs @param {string} query @param {{limit?:number,now?:number,valuePredictor?:(features:Record<string,number>)=>number,conceptKey?:string}} [options] */
export function retrieveMemories(docs, query, options = {}) {
  const limit = options.limit ?? 5;
  const now = options.now ?? Date.now();
  const lexical = bm25Scores(query, docs);
  const queryTerms = new Set(tokenize(query));
  const lexicalSeeds = new Set([...docs]
    .sort((a, b) => (lexical.get(b.id) ?? 0) - (lexical.get(a.id) ?? 0))
    .slice(0, Math.max(3, limit))
    .filter((doc) => (lexical.get(doc.id) ?? 0) > 0)
    .map((doc) => doc.id));
  const candidates = docs.map((doc) => {
    const termCoverage = tokenize(doc.text).filter((token) => queryTerms.has(token)).length / Math.max(1, queryTerms.size);
    const conceptMatch = options.conceptKey && doc.conceptKey === options.conceptKey ? 1 : 0;
    const timestamp = doc.createdAt ? new Date(doc.createdAt).getTime() : now;
    const ageDays = Math.max(0, (now - timestamp) / 86_400_000);
    const recency = Math.exp(-ageDays / 45);
    const predictedValue = options.valuePredictor?.(doc.features ?? {}) ?? 0.5;
    const associationCount = (doc.associations ?? []).filter((id) => lexicalSeeds.has(id)).length;
    const associationBoost = Math.min(1, associationCount / 2);
    const score =
      0.49 * (lexical.get(doc.id) ?? 0) +
      0.14 * termCoverage +
      0.10 * conceptMatch +
      0.10 * predictedValue +
      0.06 * recency +
      0.11 * associationBoost;
    return { ...doc, score, lexicalScore: lexical.get(doc.id) ?? 0, predictedValue, associationBoost };
  });

  // Greedy maximal-marginal-relevance reranking reduces duplicate evidence.
  const selected = [];
  const remaining = [...candidates];
  while (remaining.length && selected.length < limit) {
    let bestIndex = 0;
    let bestScore = -Infinity;
    for (let index = 0; index < remaining.length; index += 1) {
      const candidate = remaining[index];
      const redundancy = selected.length
        ? Math.max(...selected.map((picked) => overlap(candidate.text, picked.text)))
        : 0;
      const mmr = 0.82 * candidate.score - 0.18 * redundancy;
      if (mmr > bestScore) {
        bestScore = mmr;
        bestIndex = index;
      }
    }
    selected.push({ ...remaining.splice(bestIndex, 1)[0], mmrScore: bestScore });
  }
  return selected;
}

/** @param {string} a @param {string} b */
function overlap(a, b) {
  const left = new Set(tokenize(a));
  const right = new Set(tokenize(b));
  if (!left.size || !right.size) return 0;
  let common = 0;
  for (const token of left) if (right.has(token)) common += 1;
  return common / Math.min(left.size, right.size);
}
