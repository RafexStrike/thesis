import { readFile, writeFile, mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";

const args = process.argv.slice(2);
const inputArg = args.find((arg) => arg.startsWith("--data="))?.slice(7)
  ?? args[args.indexOf("--data") + 1];
if (!inputArg) {
  console.error("Usage: node scripts/analyze-memory-trial.js --data path/to/randomized-outcomes.json [--bootstrap=5000] [--out=report.json]");
  process.exit(2);
}
const inputPath = resolve(inputArg);
const bootstrapCount = Math.max(500, Number(args.find((arg) => arg.startsWith("--bootstrap="))?.slice(12) ?? 5000));
const outputArg = args.find((arg) => arg.startsWith("--out="))?.slice(6);
const raw = JSON.parse(await readFile(inputPath, "utf8"));
const rows = raw.filter((item) => item && ["MEMORY_ON", "MEMORY_OFF"].includes(item.arm) && Number.isFinite(item.normalizedReward));
const byArm = new Map([["MEMORY_ON", new Map()], ["MEMORY_OFF", new Map()]]);
for (const row of rows) {
  const groups = byArm.get(row.arm);
  const clusterId = String(row.clusterId ?? row.participantId ?? row.outcomeId);
  const values = groups.get(clusterId) ?? [];
  values.push(row.normalizedReward);
  groups.set(clusterId, values);
}
const treatmentClusters = clusterMeans(byArm.get("MEMORY_ON"));
const controlClusters = clusterMeans(byArm.get("MEMORY_OFF"));
if (!treatmentClusters.length || !controlClusters.length) {
  throw new Error(`Need both randomized arms. Found MEMORY_ON clusters=${treatmentClusters.length}, MEMORY_OFF clusters=${controlClusters.length}.`);
}
const treatmentMean = mean(treatmentClusters);
const controlMean = mean(controlClusters);
const observedDifference = treatmentMean - controlMean;
const interval = bootstrapDifference(treatmentClusters, controlClusters, bootstrapCount, 20261218);
const report = {
  analysis: "cluster-level intention-to-treat descriptive comparison",
  source: inputPath,
  randomizedOutcomeRows: rows.length,
  treatmentClusters: treatmentClusters.length,
  controlClusters: controlClusters.length,
  treatmentMeanNormalizedReward: treatmentMean,
  controlMeanNormalizedReward: controlMean,
  treatmentMinusControl: observedDifference,
  bootstrap95PercentileInterval: interval,
  bootstrapReplicates: bootstrapCount,
  interpretation: "This is a cluster-level descriptive estimate. The interval is a nonparametric bootstrap over randomized assignment clusters, not a substitute for a preregistered causal analysis. The normalized reward is a prototype composite derived from baseline, follow-up and optional transfer scores.",
};
console.log(JSON.stringify(report, null, 2));
if (outputArg) {
  const outputPath = resolve(outputArg);
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(report, null, 2)}\n`);
  console.log(`Saved ${outputPath}`);
}

function clusterMeans(groups) {
  return [...groups.values()].map(mean).filter(Number.isFinite);
}
function mean(values) { return values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0; }
function bootstrapDifference(treatment, control, iterations, seed) {
  const random = seededRandom(seed);
  const samples = new Array(iterations);
  for (let i = 0; i < iterations; i += 1) {
    samples[i] = mean(resample(treatment, random)) - mean(resample(control, random));
  }
  samples.sort((a, b) => a - b);
  return { lower: percentile(samples, 0.025), upper: percentile(samples, 0.975) };
}
function resample(values, random) {
  return Array.from({ length: values.length }, () => values[Math.floor(random() * values.length)]);
}
function percentile(sorted, p) { return sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(p * sorted.length)))]; }
function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
}
