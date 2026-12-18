# Outcome-Grounded Learner Memory

## Purpose

This module is a research prototype for an outcome-grounded episodic-semantic memory layer in an LLM tutoring system. It is not a biological brain simulation and does not claim biologically equivalent mechanisms. It borrows functional ideas: episodic encoding, associative retrieval, slower consolidation, uncertainty-aware learner-state updates, and selective retention.

The central research problem is the **memory-to-learning-state problem**: turning language-rich learner interactions into revisable, evidence-linked estimates of learner knowledge, then testing whether those memories improve later independent learning.

## Runtime architecture

1. **Fast path — query-time retrieval**
   - `prepareTutorMemory()` applies a participant-level experiment assignment first. In the memory-on arm it fetches active episodes, semantic learner state and association edges; in the memory-off arm it skips memory retrieval queries.
   - The retrieval engine combines BM25 lexical relevance, query-term coverage, concept match, predicted utility, temporal decay, associative expansion and MMR-style diversity.
   - Semantic learner state is available even when no particular episode ranks highly; retrieved episodes are included only when relevant. The returned context labels beliefs as uncertain and past attempts as historical evidence.
   - Every retrieval is logged as a `MemoryExposure` with the actual episodes and the treatment arm shown to the tutor.

2. **Encoding path — after an evaluated attempt**
   - `captureLearningAttempt()` stores an immutable `LearningEpisode` (except lifecycle status).
   - It calculates transparent salience features: surprise, novelty, diagnostic value, difficulty, independence and recurrence.
   - A high-salience one-off difficult event can be retained provisionally, so recurrence is not required for every useful episode.
   - A weighted Beta-Bernoulli update maintains per-concept mastery mean and variance. Assistance, task difficulty, lexical novelty and repeated attempts within the same session alter evidence weight. Each episode snapshots the mastery posterior before and after the update.
   - A misconception label returned by the evaluator is stored as a provisional hypothesis, not a fact.
   - Associations connect episodes to earlier episodes about the same concept and to episodes about prerequisite concepts.

3. **Slow path — consolidation**
   - `consolidateLearnerMemory()` examines evidence supporting and contradicting a hypothesis.
   - A hypothesis is made `ACTIVE` only when its posterior confidence is at least 0.70 and supporting evidence comes from at least two session identifiers.
   - It is marked `RESOLVED` only after at least two independent contradictory sessions and posterior confidence at most 0.30.
   - Supporting episodes are marked `CONSOLIDATED`; the original episode contents remain intact.
   - Active episodes are re-scored with the latest outcome-trained value model and the fixed active-memory budget is re-enforced.
   - If the caller has no explicit session ID, the service conservatively uses the plan ID as the session boundary. This avoids counting repeated attempts inside one plan as independent sessions, but it can undercount genuinely separate visits to the same plan. For a proper longitudinal study, pass a stable session ID from the client/runner.

4. **Outcome-feedback path**
   - `recordDelayedLearningOutcome()` records a separately assessed baseline, follow-up and optional transfer score.
   - The transparent online value estimator is updated only for randomized experiment exposures. The memory-off arm supplies an all-zero feature vector, while the memory-on arm supplies the retrieved-memory feature bundle. Policy updates use an outcome-ID ledger and optimistic concurrency so retries do not apply one outcome twice.
   - Inverse-propensity weights are clipped at 5 to reduce variance.
   - The value estimator is a predictive policy component, not proof of an individual memory's causal value. Causal conclusions require analysis of randomized assignments and delayed outcomes at the participant/cluster level.

## Persistent collections

| Collection | Purpose |
|---|---|
| `LearningEpisode` | Immutable evidence for a learner interaction plus mutable lifecycle status. |
| `LearnerBelief` | Per-concept Beta parameters, uncertainty, evidence IDs and misconception hypotheses. |
| `MemoryAssociation` | Directed links between episodes. Both directions are written for undirected associations. |
| `MemoryExposure` | What the tutor actually saw, retrieval result, experiment assignment and propensity. |
| `MemoryAssignment` | Stable randomized arm per participant across all concepts and plans. The plan/node fields record the first exposure. |
| `MemoryOutcome` | Delayed independent learning outcome associated with an exposure. |
| `MemoryPolicyState` | Online value-estimator weights. |

## Important limitations

- Mastery probabilities are weighted Beta estimates, not yet calibrated against an external proficiency criterion. Their calibration must be measured (Brier score, log loss, reliability diagrams) before interpreting them as true probabilities.
- Misconception extraction currently uses a structured LLM evaluator field. It can be wrong; labels require human-annotated validation and should remain provisional.
- The current feature model is a transparent logistic predictor, not a learned cognitive model. It requires randomized delayed-outcome data to adapt. Policy updates use optimistic concurrency and an outcome-id ledger so retries do not apply the same outcome twice. The ledger grows with the number of policy-training outcomes and will need a compact archival strategy at larger scale.
- The experiment assignment is stable at the participant level (`user:<id>`), not per question or node. This avoids switching a learner between memory-on and memory-off conditions while their memory persists across concepts. The stored plan/node fields identify the first exposure. Outcomes must be analysed at the participant cluster level.
- The service currently uses the plan ID as a conservative session proxy unless an explicit session ID is supplied.
- Delayed outcomes are entered through a CLI/manual assessment workflow. An automated delayed-test scheduler has not been added.
- The tutor integration is best-effort: memory errors are logged and do not block teaching feedback.
- The initial retrieval implementation is lexical/hybrid. It does not include dense embeddings or a neural reranker.

## Environment

The original server dependencies are Express, Mongoose, dotenv, TypeScript and tsx. MongoDB and a Gemini API key are required for the full tutor integration. The pure JavaScript core and retrieval benchmarks run with Node.js 22+ without MongoDB or a model API.

Relevant environment variables:

```dotenv
MONGODB_URI=mongodb://... or mongodb+srv://...
GEMINI_API_KEY=...
MEMORY_EXPERIMENT=false
MEMORY_CONTROL_RATE=0.10
MEMORY_POLICY_LEARNING=false
```

`MEMORY_EXPERIMENT=true` enables randomized memory-on/memory-off assignment. The default control rate is 10%; allowed configured values are clipped to [0.05, 0.50]. Do not enable this on real learners without ethics approval, consent, an assessment plan and a pre-registered analysis protocol.
