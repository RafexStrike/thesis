import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { bm25Scores, retrieveMemories } from "../src/modules/learner-memory/core/retrieval.js";

const args = process.argv.slice(2);
const pathArg = args.find((arg) => arg.startsWith("--data="))?.split("=")[1]
  ?? args[args.indexOf("--data") + 1];
if (!pathArg) {
  console.error("Usage: node scripts/benchmark-locomo.js --data benchmarks/data/locomo10.json [--k 1,3,5,10]");
  process.exit(2);
}
const dataPath = resolve(pathArg);
const kValues = (args.find((arg) => arg.startsWith("--k="))?.split("=")[1] ?? "1,3,5,10")
  .split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0);
const outputArg = args.find((arg) => arg.startsWith("--out="))?.slice(6);
const samples = JSON.parse(await readFile(dataPath, "utf8"));
const metricNames = ["hitRate", "evidenceRecall", "mrr"];
const totals = Object.fromEntries(["hybrid", "bm25", "recency"].map((name) => [name, Object.fromEntries(kValues.map((k) => [k, Object.fromEntries(metricNames.map((m) => [m, 0]))]))]));
let evaluated = 0;
let skippedNoEvidence = 0;

for (const sample of samples) {
  const conversation = sample.conversation ?? {};
  const sessionKeys = Object.keys(conversation)
    .map((key) => ({ key, match: /^session_(\d+)$/.exec(key) }))
    .filter((entry) => entry.match)
    .sort((a, b) => Number(a.match[1]) - Number(b.match[1]));
  const docs = [];
  const latestSessionNumber = Math.max(1, ...sessionKeys.map(({ match }) => Number(match[1])));
  const benchmarkNow = Date.now();
  for (const { key, match } of sessionKeys) {
    const sessionNumber = Number(match[1]);
    for (const turn of conversation[key] ?? []) {
      const id = String(turn.dia_id ?? `D${sessionNumber}:${docs.length + 1}`);
      const content = `${turn.speaker ?? ""}: ${turn.text ?? ""} ${turn.blip_caption ?? ""}`.trim();
      if (!content) continue;
      // Preserve relative session recency without interpreting session indices as Unix timestamps.
      docs.push({ id, text: content, createdAt: benchmarkNow - (latestSessionNumber - sessionNumber) * 86_400_000 });
    }
  }
  if (!docs.length) continue;
  for (const item of sample.qa ?? []) {
    const evidence = normalizeEvidence(item.evidence ?? []);
    if (!evidence.length) { skippedNoEvidence += 1; continue; }
    evaluated += 1;
    const lexicalMap = bm25Scores(item.question, docs);
    const lexical = [...docs].sort((a, b) => (lexicalMap.get(b.id) ?? 0) - (lexicalMap.get(a.id) ?? 0));
    const recency = [...docs].sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
    const hybrid = retrieveMemories(docs, item.question, {
      limit: Math.max(...kValues),
      now: benchmarkNow,
      valuePredictor: () => 0.5,
    });
    for (const k of kValues) {
      addMetrics(totals.hybrid[k], hybrid.slice(0, k).map((d) => d.id), evidence);
      addMetrics(totals.bm25[k], lexical.slice(0, k).map((d) => d.id), evidence);
      addMetrics(totals.recency[k], recency.slice(0, k).map((d) => d.id), evidence);
    }
  }
}

for (const name of Object.keys(totals)) {
  for (const k of kValues) {
    for (const metric of metricNames) totals[name][k][metric] /= Math.max(1, evaluated);
  }
}
const report = {
  benchmark: "LoCoMo evidence retrieval (retrieval-only; not end-to-end answer accuracy)",
  data: dataPath,
  conversations: samples.length,
  evaluatedQuestions: evaluated,
  skippedQuestionsWithoutEvidence: skippedNoEvidence,
  metrics: totals,
  note: "Evidence Recall@k measures the fraction of annotated evidence turns retrieved. MRR uses the first retrieved annotated evidence turn. This runner does not call an LLM judge or score answer generation.",
};
console.log(JSON.stringify(report, null, 2));
if (outputArg) {
  const outputPath = resolve(outputArg);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Saved ${outputPath}`);
}

function normalizeEvidence(raw) {
  const values = Array.isArray(raw) ? raw : [raw];
  return [...new Set(values.flatMap((value) => String(value).split(/[;,]/).map((id) => id.trim()).filter(Boolean)))];
}

function addMetrics(target, rankedIds, evidence) {
  const relevant = new Set(evidence);
  const hits = rankedIds.filter((id) => relevant.has(id));
  target.hitRate += hits.length > 0 ? 1 : 0;
  target.evidenceRecall += hits.length / relevant.size;
  const firstRank = rankedIds.findIndex((id) => relevant.has(id));
  target.mrr += firstRank >= 0 ? 1 / (firstRank + 1) : 0;
}
