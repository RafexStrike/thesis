import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const inputArg = args.find((arg) => arg.startsWith("--data="))?.slice(7)
  ?? args[args.indexOf("--data") + 1];
if (!inputArg) {
  console.error("Usage: node scripts/evaluate-mastery-calibration.js --data path/to/predictions.jsonl [--bins=10] [--out=report.json]");
  process.exit(2);
}
const inputPath = resolve(inputArg);
const bins = Math.max(2, Math.min(50, Number(args.find((arg) => arg.startsWith("--bins="))?.slice(7) ?? 10)));
const outputArg = args.find((arg) => arg.startsWith("--out="))?.slice(6);
const content = await readFile(inputPath, "utf8");
const rows = content.trim().startsWith("[")
  ? JSON.parse(content)
  : content.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
const observations = rows.map((row) => ({
  predicted: Number(row.predictedMastery),
  observed: Number(row.observedMastery),
})).filter((row) => Number.isFinite(row.predicted) && row.predicted >= 0 && row.predicted <= 1 && (row.observed === 0 || row.observed === 1));
if (!observations.length) throw new Error("No valid rows. Each row needs predictedMastery in [0,1] and observedMastery equal to 0 or 1.");
const brier = mean(observations.map((row) => (row.predicted - row.observed) ** 2));
const logLoss = mean(observations.map((row) => {
  const p = Math.min(1 - 1e-12, Math.max(1e-12, row.predicted));
  return -(row.observed * Math.log(p) + (1 - row.observed) * Math.log(1 - p));
}));
const binsData = Array.from({ length: bins }, (_, index) => ({
  bin: index,
  lower: index / bins,
  upper: (index + 1) / bins,
  count: 0,
  meanPrediction: 0,
  observedRate: 0,
}));
for (const row of observations) {
  const index = Math.min(bins - 1, Math.floor(row.predicted * bins));
  binsData[index].count += 1;
  binsData[index].meanPrediction += row.predicted;
  binsData[index].observedRate += row.observed;
}
let ece = 0;
for (const item of binsData) {
  if (!item.count) continue;
  item.meanPrediction /= item.count;
  item.observedRate /= item.count;
  ece += (item.count / observations.length) * Math.abs(item.meanPrediction - item.observedRate);
}
const report = {
  evaluation: "binary mastery calibration",
  source: inputPath,
  observations: observations.length,
  brierScore: brier,
  logLoss,
  expectedCalibrationError: ece,
  bins: binsData,
  note: "Observed labels must be independent criterion assessments, not the same LLM grader outputs used to update the learner model. Lower Brier, log loss and ECE are better.",
};
console.log(JSON.stringify(report, null, 2));
if (outputArg) {
  const outputPath = resolve(outputArg);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Saved ${outputPath}`);
}
function mean(values) { return values.reduce((sum, value) => sum + value, 0) / values.length; }
