import test from "node:test";
import assert from "node:assert/strict";
import { LearnerMemoryEngine } from "../core/engine.js";
import { betaMean, updateMasteryPosterior } from "../core/posterior.js";

const BASE = {
  userId: "learner-1",
  conceptKey: "javascript closures",
  conceptName: "JavaScript closures",
  question: "Explain what a closure retains.",
  answer: "A closure retains access to the lexical environment.",
  correct: true,
  difficulty: 0.6,
  assistance: 0,
};

test("Beta learner state updates more cautiously for heavily assisted answers", () => {
  const prior = { alpha: 1, beta: 1 };
  const independent = updateMasteryPosterior(prior, { correct: true, assistance: 0, difficulty: 0.8 });
  const assisted = updateMasteryPosterior(prior, { correct: true, assistance: 1, difficulty: 0.8 });
  assert.ok(independent.alpha > assisted.alpha);
  assert.ok(betaMean(independent) > betaMean(assisted));
  assert.ok(betaMean(prior) === 0.5);
});

test("Near-duplicate attempts in the same session add less mastery evidence", () => {
  const prior = { alpha: 1, beta: 1 };
  const fresh = updateMasteryPosterior(prior, { correct: true, assistance: 0, difficulty: 0.8, novelty: 1, sessionRepeatCount: 0 });
  const repeated = updateMasteryPosterior(prior, { correct: true, assistance: 0, difficulty: 0.8, novelty: 0.05, sessionRepeatCount: 2 });
  assert.ok(fresh.alpha - 1 > repeated.alpha - 1);
});

test("A rare, high-difficulty diagnostic failure is retained provisionally", () => {
  const engine = new LearnerMemoryEngine();
  const result = engine.ingest({
    ...BASE,
    id: "rare-critical",
    correct: false,
    difficulty: 0.95,
    answer: "The loop copies the variable when the closure is created, because each function gets its own separate scope.",
    reasoning: "I think the callback stores a copy of the value at the moment the function is declared.",
    misconceptionLabel: "confuses closure capture with value copying",
    sessionId: "session-1",
  });
  assert.equal(result.episode.status, "PROVISIONAL");
  assert.ok(result.episode.salience >= 0.74);
  assert.equal(result.belief.misconceptions[0].status, "PROVISIONAL");
});

test("Repeated evidence across independent sessions consolidates a hypothesis", () => {
  const engine = new LearnerMemoryEngine({ consolidationMinSessions: 2 });
  engine.ingest({ ...BASE, id: "e1", correct: false, difficulty: 0.9, misconceptionLabel: "confuses closure capture with copying", sessionId: "s1" });
  engine.ingest({ ...BASE, id: "e2", correct: false, difficulty: 0.9, misconceptionLabel: "confuses closure capture with copying", sessionId: "s2", createdAt: "2026-12-17T10:00:00.000Z" });
  const result = engine.consolidate("learner-1");
  const belief = engine.getBelief("learner-1", "javascript closures");
  assert.equal(result.episodesReviewed, 2);
  assert.equal(belief.misconceptions[0].status, "ACTIVE");
  assert.ok(belief.misconceptions[0].confidence > 0.7);
});

test("Slow consolidation marks only evidence-backed episodes as consolidated", () => {
  const engine = new LearnerMemoryEngine({ consolidationMinSessions: 2 });
  const first = engine.ingest({ ...BASE, id: "single", correct: false, difficulty: 0.95, misconceptionLabel: "confuses captured binding with copied value", sessionId: "s1" });
  engine.consolidate("learner-1");
  assert.equal(first.episode.status, "PROVISIONAL", "a one-session observation must not become a durable consolidated diagnosis");

  engine.ingest({ ...BASE, id: "repeat", correct: false, difficulty: 0.95, misconceptionLabel: "confuses captured binding with copied value", sessionId: "s2" });
  engine.consolidate("learner-1");
  assert.equal(engine.episodes.get("single").status, "CONSOLIDATED");
  assert.equal(engine.episodes.get("repeat").status, "CONSOLIDATED");
});

test("A single contradictory or correct response does not silently erase a hypothesis", () => {
  const engine = new LearnerMemoryEngine({ consolidationMinSessions: 2 });
  engine.ingest({ ...BASE, id: "e1", correct: false, difficulty: 0.9, misconceptionLabel: "confuses closure capture with copying", sessionId: "s1" });
  engine.ingest({ ...BASE, id: "e2", correct: true, difficulty: 0.9, assistance: 0, misconceptionLabel: "confuses closure capture with copying", sessionId: "s2" });
  engine.consolidate("learner-1");
  const hypothesis = engine.getBelief("learner-1", "javascript closures").misconceptions[0];
  assert.equal(hypothesis.status, "PROVISIONAL");
});

test("Retrieval returns evidence with explicit relevance scores", () => {
  const engine = new LearnerMemoryEngine();
  engine.ingest({ ...BASE, id: "closure", correct: false, question: "What does a closure retain?", answer: "It retains lexical scope.", forceRetain: true });
  engine.ingest({ ...BASE, id: "array", conceptKey: "javascript arrays", question: "How do array indexes work?", answer: "Indexes start at zero.", forceRetain: true });
  const result = engine.retrieve("learner-1", "JavaScript closure lexical scope", { limit: 2 });
  assert.equal(result[0].id, "closure");
  assert.ok(result[0].score > result[1].score);
});

test("Outcome model learns only from randomized exposures", () => {
  const randomOn = () => 0.99;
  const engine = new LearnerMemoryEngine({ random: randomOn });
  engine.ingest({ ...BASE, id: "mem-1", forceRetain: true });
  const observational = engine.prepareContext({ userId: "learner-1", conceptKey: BASE.conceptKey, query: "closure lexical scope" });
  const before = engine.valueModel.toJSON().updates;
  engine.recordDelayedOutcome({ exposureId: observational.exposure.id, baselineScore: 0.4, followupScore: 0.8, transferScore: 0.7 });
  assert.equal(engine.valueModel.toJSON().updates, before);

  const randomized = engine.prepareContext({ userId: "learner-1", conceptKey: BASE.conceptKey, query: "closure lexical scope", experiment: true, controlRate: 0.1 });
  engine.recordDelayedOutcome({ exposureId: randomized.exposure.id, baselineScore: 0.4, followupScore: 0.8, transferScore: 0.7 });
  assert.equal(engine.valueModel.toJSON().updates, before + 1);
});

test("Memory-off experiment assignment produces an empty tutor context and informs the control baseline", () => {
  const engine = new LearnerMemoryEngine({ random: () => 0 });
  engine.ingest({ ...BASE, id: "mem-1", forceRetain: true });
  const result = engine.prepareContext({ userId: "learner-1", conceptKey: BASE.conceptKey, query: "closure", experiment: true, controlRate: 0.2 });
  assert.equal(result.exposure.arm, "MEMORY_OFF");
  assert.equal(result.contextText, "");
  assert.equal(result.exposure.propensity, 0.2);
  const repeatedExposure = engine.prepareContext({ userId: "learner-1", conceptKey: BASE.conceptKey, query: "different query", experiment: true, controlRate: 0.2 });
  assert.equal(repeatedExposure.exposure.arm, "MEMORY_OFF", "assignment stays stable for the participant across concepts");
  const otherConceptExposure = engine.prepareContext({ userId: "learner-1", conceptKey: "javascript arrays", query: "array indexing", experiment: true, controlRate: 0.2 });
  assert.equal(otherConceptExposure.exposure.arm, "MEMORY_OFF", "a participant must not switch arms across concepts");
  const updatesBefore = engine.valueModel.toJSON().updates;
  engine.recordDelayedOutcome({ exposureId: result.exposure.id, baselineScore: 0.4, followupScore: 0.6, transferScore: 0.6 });
  assert.equal(engine.valueModel.toJSON().updates, updatesBefore + 1);
});
