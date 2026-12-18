# Implementation report: outcome-grounded learner memory

## What is implemented

- An evidence-preserving episodic store (`LearningEpisode`) with original question, response, feedback, task difficulty, assistance proxy, outcome and lifecycle state.
- A per-concept semantic learner state (`LearnerBelief`) using a weighted Beta-Bernoulli posterior, uncertainty and evidence-linked misconception hypotheses.
- Associative edges between same-concept episodes and prerequisite-concept episodes.
- Query-time hybrid retrieval (BM25, term coverage, concept match, temporal decay, association boost and MMR-style diversity).
- A provisional salience/retention rule that can preserve a rare, high-difficulty event without requiring recurrence.
- A slow consolidation path that requires evidence across independent session identifiers, handles explicitly contradicted hypotheses, re-scores memory with the current value policy and enforces an active-memory budget.
- Randomized, participant-stable memory-on/memory-off assignments and exposure logging.
- Manual capture of independent baseline/follow-up/transfer outcomes and an outcome-trained, idempotent online value model.
- Export, calibration and descriptive cluster-level trial-analysis tools.
- Retrieval-only benchmark runners for LoCoMo and LongMemEval, with BM25 and recency baselines.

## What has actually been run

- Pure JavaScript memory-engine tests: 9 passed, 0 failed.
- JavaScript syntax checks: passed for the memory core and benchmark scripts.
- TypeScript syntax transpilation: 65 TypeScript files parsed with zero syntax diagnostics using the globally installed TypeScript 5.8.3 compiler. This is a syntax check, not a full TypeScript type-check or application build.
- LoCoMo-shaped smoke fixture: 3 questions. Hybrid HitRate@1 = 1.00, BM25 = 1.00, recency = 0.33.
- LongMemEval-shaped smoke fixture: 2 answerable questions (one abstention skipped). Hybrid HitRate@1 = 1.00, BM25 = 0.50, recency = 0.50.
- Trial-analysis and mastery-calibration scripts ran on tiny synthetic fixtures. Their values are software smoke tests only, not empirical evidence.

## What has not been demonstrated

- No full LoCoMo or LongMemEval result is claimed. The public datasets could not be downloaded in this container because network/DNS access was unavailable.
- The tiny fixtures are hand-authored and too small to support a performance claim. Hybrid retrieval has not been shown to beat an official leaderboard baseline.
- No real learners have participated; therefore no learning gain, delayed-retention improvement, calibration quality or tutoring benefit has been measured.
- The full TypeScript build, MongoDB integration tests and live Gemini tutor path were not run. `npm ci` timed out, and runtime packages such as Mongoose, Express and tsx were unavailable in the container.

## Research status

This is an executable research prototype, not a validated research result. The value model is currently a transparent logistic estimator whose initial weights are heuristic. The Beta mastery posterior is not yet calibrated. The LLM grader's misconception labels require independent human validation. The retry-count-based assistance value is only a temporary proxy and should be replaced with actual hint/scaffold event logs.

## Reproduction

```bash
npm ci
npm run test-memory-core
npm run download:benchmarks
npm run benchmark:locomo
npm run benchmark:longmemeval
```

For the full tutor integration, configure `.env` from `.env.example`, provision MongoDB, and run the existing test suite. Do not enable randomized experiments with real learners without consent, ethics approval, a suitable delayed-assessment protocol and a preregistered analysis plan.
