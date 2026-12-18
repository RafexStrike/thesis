import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, dirname } from "node:path";
import { bm25Scores, retrieveMemories } from "../src/modules/learner-memory/core/retrieval.js";
import { jaccardSimilarity } from "../src/modules/learner-memory/core/text.js";

const args = process.argv.slice(2);
const dataPathArg = args.find((arg) => arg.startsWith("--data="))?.slice(7)
  ?? args[args.indexOf("--data") + 1];
if (!dataPathArg) {
  console.error("Usage: node scripts/benchmark-longmemeval.js --data benchmarks/data/longmemeval_s_cleaned.json [--k=1,3,5,10] [--limit=50] [--out=benchmarks/results/longmemeval.json]");
  process.exit(2);
}
const dataPath = resolve(dataPathArg);
const kValues = (args.find((arg) => arg.startsWith("--k="))?.slice(4) ?? "1,3,5,10")
  .split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
const limitArg = args.find((arg) => arg.startsWith("--limit="));
const sampleLimit = limitArg ? Math.max(1, Number(limitArg.slice(8))) : Infinity;
const outputArg = args.find((arg) => arg.startsWith("--out="))?.slice(6);
const samples = JSON.parse(await readFile(dataPath, "utf8"));
const selectedSamples = samples.slice(0, sampleLimit);
const metricNames = ["hitRate", "sessionRecall", "mrr", "precision"];
const methods = ["hybrid", "bm25", "recency"];
const totals = Object.fromEntries(methods.map((method) => [method, Object.fromEntries(kValues.map((k) => [k, zeroMetrics()]))]));
const categoryTotals = new Map();
let evaluated = 0;
let skippedAbstention = 0;
let skippedNoEvidence = 0;

for (const sample of selectedSamples) {
  const questionDate = parseDate(sample.question_date) ?? Date.now();
  const docs = buildSessionDocuments(sample, questionDate);
  if (!docs.length) continue;
  const evidence = new Set((sample.answer_session_ids ?? []).map(String));
  if (!evidence.size) {
    const hasAnswerSessions = docs.filter((doc) => doc.hasAnswer).map((doc) => doc.id);
    for (const id of hasAnswerSessions) evidence.add(id);
  }
  const category = sample.question_type ?? (String(sample.question_id ?? "").endsWith("_abs") ? "abstention" : "unknown");
  if (String(sample.question_id ?? "").endsWith("_abs") || category === "abstention") {
    skippedAbstention += 1;
    continue;
  }
  if (!evidence.size) {
    skippedNoEvidence += 1;
    continue;
  }
  evaluated += 1;
  const lexicalScores = bm25Scores(sample.question ?? "", docs);
  const bm25 = [...docs].sort((a, b) => (lexicalScores.get(b.id) ?? 0) - (lexicalScores.get(a.id) ?? 0));
  const recency = [...docs].sort((a, b) => b.createdAt - a.createdAt);
  const hybridDocs = docs.map((doc) => ({
    ...doc,
    associations: docs
      .filter((other) => other.id !== doc.id)
      .map((other) => ({ id: other.id, similarity: jaccardSimilarity(doc.text, other.text) }))
      .filter((edge) => edge.similarity >= 0.12)
      .sort((a, b) => b.similarity - a.similarity)
      .slice(0, 5)
      .map((edge) => edge.id),
  }));
  const hybrid = retrieveMemories(hybridDocs, sample.question ?? "", {
    limit: Math.max(...kValues),
    now: questionDate,
    valuePredictor: (features) => 0.5,
  });
  const rankings = { hybrid: hybrid.map((doc) => doc.id), bm25: bm25.map((doc) => doc.id), recency: recency.map((doc) => doc.id) };
  for (const method of methods) for (const k of kValues) addMetrics(totals[method][k], rankings[method].slice(0, k), evidence);
  const categoryRow = categoryTotals.get(category) ?? {
    sampleCount: 0,
    ...Object.fromEntries(methods.map((method) => [method, zeroMetrics()])),
  };
  categoryRow.sampleCount += 1;
  for (const method of methods) {
    const metrics = measure(rankings[method].slice(0, Math.max(...kValues)), evidence);
    categoryRow[method].hitRate += metrics.hitRate;
    categoryRow[method].sessionRecall += metrics.sessionRecall;
    categoryRow[method].mrr += metrics.mrr;
    categoryRow[method].precision += metrics.precision;
  }
  categoryTotals.set(category, categoryRow);
}

for (const method of methods) for (const k of kValues) for (const metric of metricNames) totals[method][k][metric] /= Math.max(1, evaluated);
for (const row of categoryTotals.values()) {
  const count = Math.max(1, row.sampleCount);
  for (const method of methods) for (const metric of metricNames) row[method][metric] /= count;
}
const report = {
  benchmark: "LongMemEval session-level evidence retrieval",
  data: dataPath,
  totalSamplesInFile: samples.length,
  evaluatedQuestions: evaluated,
  skippedAbstention,
  skippedNoEvidence,
  kValues,
  metrics: totals,
  categoryMetricsAtMaxK: Object.fromEntries([...categoryTotals.entries()].sort(([a], [b]) => a.localeCompare(b))),
  note: "Retrieval-only evaluation: no LLM answer generation or judge. Evidence is session-level answer_session_ids, falling back to turn-level has_answer labels. Hybrid uses BM25, temporal recency, query coverage, associative lexical links and MMR diversity. This is not an end-to-end learner-outcome benchmark.",
};
console.log(JSON.stringify(report, null, 2));
if (outputArg) {
  const outputPath = resolve(outputArg);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Saved ${outputPath}`);
}

function buildSessionDocuments(sample, questionDate) {
  const sessions = Array.isArray(sample.haystack_sessions) ? sample.haystack_sessions : [];
  const ids = sample.haystack_session_ids ?? [];
  const dates = sample.haystack_dates ?? [];
  return sessions.map((session, index) => {
    const turns = Array.isArray(session) ? session : [session];
    const text = turns.map((turn) => {
      if (typeof turn === "string") return turn;
      return `${turn.role ?? turn.speaker ?? ""}: ${turn.content ?? turn.text ?? ""}`.trim();
    }).filter(Boolean).join("\n");
    return {
      id: String(ids[index] ?? `session-${index + 1}`),
      text,
      createdAt: parseDate(dates[index]) ?? questionDate - (sessions.length - index) * 86_400_000,
      hasAnswer: turns.some((turn) => Boolean(turn?.has_answer)),
    };
  }).filter((doc) => doc.text);
}

function parseDate(value) {
  if (!value) return null;
  const cleaned = String(value).replace(/\s*\([^)]*\)\s*/, " ").trim();
  const date = new Date(cleaned);
  return Number.isNaN(date.getTime()) ? null : date.getTime();
}

function zeroMetrics() { return { hitRate: 0, sessionRecall: 0, mrr: 0, precision: 0 }; }
function measure(rankedIds, evidence) {
  const relevant = new Set(evidence);
  const hits = rankedIds.filter((id) => relevant.has(id));
  const firstRank = rankedIds.findIndex((id) => relevant.has(id));
  return {
    hitRate: hits.length ? 1 : 0,
    sessionRecall: hits.length / relevant.size,
    mrr: firstRank >= 0 ? 1 / (firstRank + 1) : 0,
    precision: hits.length / Math.max(1, rankedIds.length),
  };
}
function addMetrics(target, rankedIds, evidence) {
  const measured = measure(rankedIds, evidence);
  for (const metric of metricNames) target[metric] += measured[metric];
}
