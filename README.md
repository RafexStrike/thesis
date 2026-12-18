# Adaptive Learning Server + Outcome-Grounded Learner Memory

TypeScript/Mongoose tutoring server with a Plan Agent, Learn Agent, prerequisite DAG, WML heuristics, telemetry and a research prototype for long-term learner memory.

The learner-memory module adds evidence-preserving episodic memory, a probabilistic per-concept learner state, associative episode links, query-time retrieval, slower consolidation and an outcome-feedback value model. It is inspired by functional principles from complementary learning systems; it is not a biological brain simulation.

## Setup

```sh
npm install
cp .env.example .env  # if available; otherwise define the variables below
npm run build
```

Required environment variables:

- `BETTER_AUTH_SECRET`
- `BETTER_AUTH_URL`
- `GEMINI_API_KEY`
- `MONGODB_URI`

Optional memory variables:

- `MEMORY_EXPERIMENT=false` — set `true` only for an approved randomized evaluation.
- `MEMORY_CONTROL_RATE=0.10` — memory-off allocation when the experiment is enabled.
- `MEMORY_POLICY_LEARNING=false` — keep the value policy frozen during evaluation; enable only in a separate policy-training phase.

When `MEMORY_EXPERIMENT=true`, treatment is assigned once per participant and remains stable across plans and concepts. The normal tutor path uses memory by default. Memory errors are best-effort and do not block tutoring.

## Interactive Plan Agent CLI

```sh
npm run runner
```

## Learner-memory commands

```sh
npm run test-memory-core
npm run memory:consolidate -- <userObjectId> [conceptKey]
npm run memory:record-outcome -- <exposureId> <baseline0to1> <followup0to1> [transfer0to1]
```

## Benchmark commands

```sh
npm run download:benchmarks
npm run benchmark:locomo
npm run benchmark:longmemeval
node scripts/analyze-memory-trial.js --data benchmarks/results/randomized-outcomes.json
node scripts/evaluate-mastery-calibration.js --data benchmarks/results/mastery-predictions.jsonl
```

Public dataset files are not bundled. Benchmark runners compare retrieval against BM25 and recency baselines. They are retrieval-only, not end-to-end QA or educational learning evaluations. See `docs/evaluation-protocol.md` before interpreting scores.

## Architecture and limitations

See:

- `docs/learner-memory-architecture.md`
- `docs/evaluation-protocol.md`

Important: the Beta mastery estimate is not yet empirically calibrated; LLM misconception labels are fallible; session identity should be supplied explicitly for real longitudinal use; delayed assessments are currently recorded manually; and no public benchmark superiority or real learner learning gain is claimed by this prototype.

## Tests

```sh
npm test
npm run test-plan-agent
npm run test-learn-agent
npm run test-full-loop
npm run test-memory-core
```

Full TypeScript/Mongo integration tests require dependencies installed and a test MongoDB URI. The pure JavaScript memory core tests and public-benchmark runners do not require MongoDB or an LLM API key.
