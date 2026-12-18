# Evaluation protocol

## 1. What can be evaluated immediately

The pure memory engine has deterministic unit tests for:

- weighted Beta mastery updates and assistance adjustment;
- one-off high-salience retention;
- misconception consolidation across independent sessions;
- contradiction handling;
- query-time memory retrieval;
- randomized-only policy learning;
- memory-off control behaviour.

Run:

```bash
npm run test-memory-core
```

The benchmark scripts compare evidence retrieval against two intentionally simple baselines:

- BM25 lexical retrieval;
- recency-only retrieval.

The hybrid method adds query coverage, recency, associations and MMR-style diversity. These retrieval benchmarks are useful external sanity checks, but do not measure student learning.

## 2. Download official datasets

```bash
npm run download:benchmarks
```

This downloads:

- LoCoMo `locomo10.json` from the official Snap Research repository;
- LongMemEval-S `longmemeval_s_cleaned.json` from the official LongMemEval Hugging Face release.

The datasets are not included in this repository archive. Check upstream dataset licences and citation instructions before redistributing them.

## 3. Run retrieval benchmarks

```bash
npm run benchmark:locomo
npm run benchmark:longmemeval
```

Optional explicit commands:

```bash
node scripts/benchmark-locomo.js --data benchmarks/data/locomo10.json --k=1,3,5,10
node scripts/benchmark-longmemeval.js --data benchmarks/data/longmemeval_s_cleaned.json --k=1,3,5,10 --out=benchmarks/results/longmemeval.json
```

Metrics:

- HitRate@k: fraction of questions for which at least one annotated evidence item appears in the top-k.
- Evidence/session Recall@k: fraction of annotated supporting items retrieved.
- MRR: reciprocal rank of the first supporting item.
- Precision@k (LongMemEval runner): fraction of returned sessions that are annotated as evidence.

LongMemEval abstention items are skipped for retrieval metrics because they have no evidence location. The runner falls back from `answer_session_ids` to turn-level `has_answer` labels when needed.

The LoCoMo and LongMemEval scripts evaluate *retrieval only*. They do not call an LLM to generate answers, use an LLM judge, or measure answer correctness. Do not compare these numbers directly with papers reporting end-to-end QA accuracy.

## 4. Benchmark baselines and reporting

Report all metrics for each method and each k. Do not report only the best k. Use the official full dataset, fixed code version, fixed parameters and repeated runs where any stochastic component is introduced. The present retrieval path is deterministic except for no relevant stochastic scoring step; experiment assignment randomness is not part of these public retrieval scripts.

The tiny fixtures under `benchmarks/fixtures/` are smoke tests only. Their scores are not public benchmark results.

## 5. Learner-outcome study (the main research evaluation)

A public conversational-memory benchmark cannot validate the central educational claim. The main study requires real learner interactions and independently scored learning outcomes.

Recommended conditions:

A. no persistent memory;
B. raw recent-attempt history;
C. conventional RAG/conversation-summary memory;
D. fixed episodic-semantic consolidation;
E. proposed outcome-grounded memory.

Hold the LLM, prompt budget, curriculum, materials and assessment rubrics constant. Randomize at learner level; the implementation keeps one stable treatment assignment per participant to avoid cross-concept contamination. Keep all records from each learner in one split. Use blind independent scoring for open responses.

Primary outcome: delayed independent retention and transfer. Secondary outcomes: immediate assessment, mastery calibration, evidence traceability, diagnosis quality, tutor-action quality and memory cost.

Pre-register the hypothesis, exclusion rules, sample-size/power calculation, stopping rule and analysis. Use cluster-robust or randomization-based estimates where assignment is clustered. Do not update the value policy using outcomes from observational assignments.

## 6. Record delayed outcomes

The CLI expects normalized scores in [0,1]:

```bash
npx tsx src/modules/learner-memory/cli/record-outcome.ts <exposureId> <baseline0to1> <followup0to1> [transfer0to1]
```

The baseline and follow-up must be independently assessed, comparable measures. A transfer score should measure a novel problem rather than repetition of the training item.

## 7. Run slow consolidation

```bash
npx tsx src/modules/learner-memory/cli/consolidate.ts <userObjectId> [conceptKey]
```

This is intentionally a separately callable slow path. A production scheduler/worker is not included in this prototype.

## 8. Export and analyse randomized trial data

```bash
npm run memory:export-trial -- benchmarks/results/randomized-outcomes.json
node scripts/analyze-memory-trial.js --data benchmarks/results/randomized-outcomes.json --bootstrap=5000
```

The export pseudonymizes participant and assignment-cluster identifiers and excludes raw dialogue. The report compares cluster-level mean normalized rewards and produces a deterministic percentile bootstrap interval. It is a descriptive research aid; final inference should use a preregistered cluster-aware/randomization-based analysis.

## 9. Evaluate mastery calibration

Prepare JSONL rows with `predictedMastery` from the learner model and `observedMastery` from an independent criterion assessment (0 or 1). Then run:

```bash
node scripts/evaluate-mastery-calibration.js --data benchmarks/results/mastery-predictions.jsonl --bins=10
```

The runner reports Brier score, log loss and expected calibration error. Do not use the same LLM grader as both the predictor and the ground-truth label source.
