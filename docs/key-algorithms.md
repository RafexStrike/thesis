# Key algorithms and transparent scoring rules

This document describes the current prototype rules. They are intentionally simple and inspectable; none should be mistaken for a validated cognitive or psychometric model.

## 1. Evidence-weighted mastery update

For a Bernoulli mastery estimate with Beta prior parameters `(alpha, beta)`, each attempt contributes a fractional evidence weight:

```js
const evidenceWeight =
  (1 - 0.65 * assistance) *
  (0.65 + 0.35 * difficulty) *
  (0.40 + 0.60 * novelty) /
  (1 + 0.30 * sameSessionRepeatCount);

alpha += correct ? evidenceWeight : 0;
beta  += correct ? 0 : evidenceWeight;
const masteryMean = alpha / (alpha + beta);
```

Assistance and repeated/near-duplicate attempts reduce evidence. Harder and more novel attempts are allowed to contribute more. The coefficients are initial heuristics and must be calibrated against independent learner assessments.

## 2. Candidate memory salience

The feature vector includes surprise, novelty, diagnostic value, difficulty, independence and recurrence. The current hand-initialized salience is:

```js
salience = clamp(
  0.30 * surprise +
  0.25 * diagnosticValue +
  0.20 * novelty +
  0.15 * difficulty +
  0.10 * independentEvidence,
  0,
  1,
);
```

A one-off event can be retained provisionally if its salience and difficulty exceed configured thresholds. This is a safety path against a pure recurrence policy; it is not claimed to identify every rare but important event.

## 3. Memory retention score

```js
retentionScore = 0.58 * salience + 0.42 * predictedUtility;
```

`predictedUtility` comes from a transparent logistic linear value estimator. Its starting weights are defaults, not learned values. In the optional training phase it receives delayed, independently scored outcomes only from randomized exposures. The policy uses optimistic concurrency and an outcome-ID ledger so retried CLI submissions do not apply the same outcome twice.

The current reward is a bounded composite:

```js
const immediateReward = clamp(
  0.5 + (followupScore - baselineScore) * 0.5, 0, 1
);
const reward = transferScore === undefined
  ? immediateReward
  : 0.7 * immediateReward + 0.3 * transferScore;
```

This is a prototype target. It must be replaced or validated with a preregistered primary endpoint, preferably delayed independent retention/transfer, before drawing scientific conclusions.

## 4. Retrieval score

The hybrid retriever combines:

- normalized BM25 lexical relevance;
- query-term coverage;
- exact concept match;
- predicted memory value;
- exponential temporal decay;
- association boost from lexical seed memories.

The candidate score is:

```js
score =
  0.49 * lexicalScore +
  0.14 * termCoverage +
  0.10 * conceptMatch +
  0.10 * predictedValue +
  0.06 * recency +
  0.11 * associationBoost;
```

A greedy maximal-marginal-relevance step then reduces redundant memories. These coefficients are fixed hyperparameters and should be tuned only on a development split, never on the final test set.

## 5. Misconception lifecycle

A diagnosis is created as `PROVISIONAL`. It can become `ACTIVE` only when:

- evidence is present from at least two distinct session identifiers; and
- the smoothed support posterior is at least 0.70.

It can become `RESOLVED` only when at least two independent sessions provide explicit contradictory evidence and the posterior is at most 0.30. The evaluator is given the current provisional labels and can nominate only an exact label when a sufficiently difficult independent correct answer directly tests it. Ordinary correct answers do not automatically contradict every recorded misconception.
