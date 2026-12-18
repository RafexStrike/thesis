import { randomUUID } from "node:crypto";
import { betaMean, betaVariance, clamp, updateMasteryPosterior } from "./posterior.js";
import { jaccardSimilarity, normalizeConceptKey } from "./text.js";
import { MemoryValueModel } from "./value-model.js";
import { retrieveMemories } from "./retrieval.js";

/**
 * Reference implementation of the outcome-grounded learner memory.
 * Persistence is deliberately injected/kept outside this pure domain engine.
 */
export class LearnerMemoryEngine {
  /** @param {{maxActiveEpisodes?:number,retentionThreshold?:number,consolidationMinSessions?:number,valueModel?:Record<string,unknown>,random?:()=>number}} [options] */
  constructor(options = {}) {
    this.maxActiveEpisodes = options.maxActiveEpisodes ?? 500;
    this.retentionThreshold = options.retentionThreshold ?? 0.57;
    this.consolidationMinSessions = options.consolidationMinSessions ?? 2;
    this.random = options.random ?? Math.random;
    this.valueModel = new MemoryValueModel(options.valueModel ?? {});
    /** @type {Map<string, any>} */ this.episodes = new Map();
    /** @type {Map<string, any>} */ this.beliefs = new Map();
    /** @type {Map<string, any>} */ this.exposures = new Map();
    /** @type {Map<string, any>} */ this.outcomes = new Map();
    /** @type {Map<string, any>} */ this.assignments = new Map();
    /** @type {Map<string, string[]>} */ this.associations = new Map();
  }

  /**
   * Store an immutable episode, update the fast learner-state estimate and
   * make a provisional retention decision.
   * @param {{id?:string,eventId?:string,userId:string,planId?:string,nodeId?:string,sessionId?:string,conceptKey:string,conceptName?:string,question?:string,answer:string,reasoning?:string,feedback?:string,correct:boolean,difficulty?:number,bloomLevel?:number,assistance?:number,misconceptionLabel?:string,relatedConceptKeys?:string[],createdAt?:string|Date,forceRetain?:boolean,source?:string}} event
   */
  ingest(event) {
    if (!event.userId || !event.conceptKey || typeof event.answer !== "string") {
      throw new Error("userId, conceptKey and answer are required to form a learning episode.");
    }
    const id = event.id ?? event.eventId ?? randomUUID();
    if (this.episodes.has(id)) return { episode: this.episodes.get(id), duplicate: true };

    const conceptKey = normalizeConceptKey(event.conceptKey);
    const beliefKey = `${event.userId}:${conceptKey}`;
    const belief = this.beliefs.get(beliefKey) ?? createBelief(event.userId, conceptKey, event.conceptName);
    const priorMastery = betaMean(belief.mastery);
    const correct = Boolean(event.correct);
    const difficulty = clamp(event.difficulty ?? bloomToDifficulty(event.bloomLevel), 0, 1);
    const assistance = clamp(event.assistance ?? 0, 0, 1);
    const content = [event.question, event.answer, event.reasoning, event.feedback].filter(Boolean).join("\n");
    const peers = [...this.episodes.values()].filter((episode) => episode.userId === event.userId && episode.conceptKey === conceptKey);
    const maxSimilarity = peers.reduce((max, peer) => Math.max(max, jaccardSimilarity(content, peer.text)), 0);
    const novelty = 1 - maxSimilarity;
    const sessionId = event.sessionId ?? (event.planId ? `plan:${event.planId}` : null);
    const sessionRepeatCount = peers.filter((peer) => peer.sessionId === sessionId).length;
    const observed = correct ? 1 : 0;
    const surprise = Math.abs(observed - priorMastery);
    const diagnosticValue = correct
      ? (priorMastery < 0.45 ? 0.45 : 0.18) + (difficulty * 0.12)
      : 0.48 + difficulty * 0.36 + (String(event.reasoning ?? "").length > 45 ? 0.12 : 0);
    const recurrence = clamp(peers.length / 4, 0, 1);
    const independentEvidence = 1 - assistance;
    const features = {
      surprise: clamp(surprise, 0, 1),
      novelty,
      diagnosticValue: clamp(diagnosticValue, 0, 1),
      difficulty,
      independentEvidence,
      recurrence,
    };
    const salience = clamp(
      0.30 * features.surprise +
      0.25 * features.diagnosticValue +
      0.20 * features.novelty +
      0.15 * features.difficulty +
      0.10 * features.independentEvidence,
      0,
      1,
    );
    const predictedUtility = this.valueModel.predict(features);
    const score = 0.58 * salience + 0.42 * predictedUtility;
    const singletonCritical = peers.length === 0 && salience >= 0.74 && difficulty >= 0.65;
    const retained = Boolean(event.forceRetain) || score >= this.retentionThreshold || singletonCritical;
    const timestamp = event.createdAt ? new Date(event.createdAt) : new Date();

    /** @type {any} */
    const episode = {
      id,
      userId: event.userId,
      planId: event.planId ?? null,
      nodeId: event.nodeId ?? null,
      sessionId,
      conceptKey,
      conceptName: event.conceptName ?? event.conceptKey,
      question: event.question ?? "",
      answer: event.answer,
      reasoning: event.reasoning ?? "",
      feedback: event.feedback ?? "",
      text: content,
      correct,
      difficulty,
      assistance,
      misconceptionLabel: normalizeConceptKey(event.misconceptionLabel ?? "") || null,
      relatedConceptKeys: (event.relatedConceptKeys ?? []).map(normalizeConceptKey).filter(Boolean),
      features,
      salience,
      predictedUtility,
      retentionScore: score,
      status: retained ? (singletonCritical ? "PROVISIONAL" : "ACTIVE") : "ARCHIVED",
      source: event.source ?? "micro-tutor-attempt",
      createdAt: timestamp.toISOString(),
      evidenceIds: [id],
    };
    const masteryBefore = { ...belief.mastery };
    const update = updateMasteryPosterior(belief.mastery, {
      correct,
      assistance,
      difficulty,
      novelty,
      sessionRepeatCount,
    });
    const masteryAfter = { alpha: update.alpha, beta: update.beta };
    episode.masteryEvidenceWeight = update.lastEvidenceWeight;
    episode.masteryBefore = { ...masteryBefore, mean: betaMean(masteryBefore) };
    episode.masteryAfter = { ...masteryAfter, mean: betaMean(masteryAfter) };
    this.episodes.set(id, episode);

    belief.mastery = { alpha: update.alpha, beta: update.beta };
    belief.effectiveEvidence = belief.mastery.alpha + belief.mastery.beta - 2;
    belief.masteryMean = betaMean(belief.mastery);
    belief.uncertainty = 1 - clamp(belief.effectiveEvidence / (belief.effectiveEvidence + 4), 0, 1);
    belief.variance = betaVariance(belief.mastery);
    belief.evidenceIds.push(id);
    belief.updatedAt = timestamp.toISOString();
    if (episode.misconceptionLabel) updateMisconception(belief, episode, correct, difficulty, assistance);
    this.beliefs.set(beliefKey, belief);

    this.#linkAssociations(episode, peers, event.relatedConceptKeys ?? []);
    this.#enforceActiveBudget(event.userId);
    return { episode, belief: structuredClone(belief), duplicate: false };
  }

  /** @param {string} userId @param {string} conceptKey */
  getBelief(userId, conceptKey) {
    const belief = this.beliefs.get(`${userId}:${normalizeConceptKey(conceptKey)}`);
    return belief ? structuredClone(belief) : createBelief(userId, normalizeConceptKey(conceptKey), conceptKey);
  }

  /**
   * Replay episodes and consolidate only evidence-supported hypotheses.
   * Single high-salience events remain provisional; one event cannot establish
   * a durable misconception by itself.
   * @param {string} userId
   */
  consolidate(userId) {
    const changed = [];
    const userEpisodes = [...this.episodes.values()].filter((episode) => episode.userId === userId);
    const consolidateEpisodeIds = new Set();
    for (const belief of this.beliefs.values()) {
      if (belief.userId !== userId) continue;
      for (const hypothesis of belief.misconceptions) {
        const independentSupport = new Set(hypothesis.supportingSessionIds).size;
        const independentContradiction = new Set(hypothesis.contradictingSessionIds).size;
        const posterior = (hypothesis.support + 1) / (hypothesis.support + hypothesis.contradiction + 2);
        hypothesis.confidence = posterior;
        if (independentSupport >= this.consolidationMinSessions && posterior >= 0.70) {
          hypothesis.status = "ACTIVE";
          for (const evidenceId of hypothesis.evidenceIds) consolidateEpisodeIds.add(evidenceId);
        } else if (independentContradiction >= this.consolidationMinSessions && posterior <= 0.30) {
          hypothesis.status = "RESOLVED";
        } else {
          hypothesis.status = "PROVISIONAL";
        }
      }
      belief.consolidatedAt = new Date().toISOString();
      changed.push(belief.conceptKey);
    }
    for (const evidenceId of consolidateEpisodeIds) {
      const episode = this.episodes.get(evidenceId);
      if (episode && episode.userId === userId && ["ACTIVE", "PROVISIONAL"].includes(episode.status)) {
        episode.status = "CONSOLIDATED";
      }
    }
    this.#enforceActiveBudget(userId);
    return { conceptsConsolidated: changed, episodesReviewed: userEpisodes.length };
  }

  /** @param {string} userId @param {string} query @param {{conceptKey?:string,limit?:number,includeArchived?:boolean,now?:number}} [options] */
  retrieve(userId, query, options = {}) {
    const docs = [...this.episodes.values()]
      .filter((episode) => episode.userId === userId)
      .filter((episode) => options.includeArchived || episode.status !== "ARCHIVED")
      .map((episode) => ({ ...episode, associations: this.associations.get(episode.id) ?? [] }));
    /** @param {Record<string,number>} features */
    const valuePredictor = (features) => this.valueModel.predict(features);
    return retrieveMemories(docs, query, {
      limit: options.limit ?? 5,
      conceptKey: options.conceptKey ? normalizeConceptKey(options.conceptKey) : undefined,
      now: options.now,
      valuePredictor,
    });
  }

  /**
   * Log the memory context actually supplied to the tutor. In experiment mode,
   * random assignment can withhold memory for a small control fraction.
   * @param {{userId:string,conceptKey:string,query:string,limit?:number,experiment?:boolean,controlRate?:number,assignmentKey?:string}} input
   */
  prepareContext(input) {
    const controlRate = clamp(input.controlRate ?? 0.1, 0.05, 0.5);
    const assignmentKey = input.assignmentKey ?? `user:${input.userId}`;
    let assignment = input.experiment ? this.assignments.get(assignmentKey) : null;
    if (input.experiment && !assignment) {
      const memoryOn = this.random() >= controlRate;
      assignment = {
        arm: memoryOn ? "MEMORY_ON" : "MEMORY_OFF",
        propensity: memoryOn ? 1 - controlRate : controlRate,
        randomized: true,
      };
      this.assignments.set(assignmentKey, assignment);
    }
    const memoryOn = assignment ? assignment.arm === "MEMORY_ON" : true;
    const retrieved = memoryOn ? this.retrieve(input.userId, input.query, { conceptKey: input.conceptKey, limit: input.limit }) : [];
    const exposure = {
      id: randomUUID(),
      userId: input.userId,
      conceptKey: normalizeConceptKey(input.conceptKey),
      query: input.query,
      assignmentKey: input.experiment ? assignmentKey : null,
      arm: memoryOn ? "MEMORY_ON" : "MEMORY_OFF",
      propensity: assignment?.propensity ?? 1,
      randomized: Boolean(assignment?.randomized),
      episodeIds: retrieved.map((item) => item.id),
      featureVector: averageFeatures(retrieved),
      createdAt: new Date().toISOString(),
    };
    this.exposures.set(exposure.id, exposure);
    const belief = this.getBelief(input.userId, input.conceptKey);
    return {
      exposure,
      retrieved,
      belief,
      contextText: memoryOn ? formatMemoryContext(retrieved, belief) : "",
    };
  }

  /**
   * A delayed, independently scored assessment provides a learning outcome.
   * The value model is updated only for randomized exposures; the off arm's
   * zero feature vector estimates the no-memory baseline.
   * @param {{id?:string,exposureId:string,baselineScore:number,followupScore:number,transferScore?:number,assessedAt?:string|Date}} outcome
   */
  recordDelayedOutcome(outcome) {
    const exposure = this.exposures.get(outcome.exposureId);
    if (!exposure) throw new Error(`Unknown memory exposure: ${outcome.exposureId}`);
    const baseline = clamp(outcome.baselineScore, 0, 1);
    const followup = clamp(outcome.followupScore, 0, 1);
    const transfer = outcome.transferScore === undefined ? null : clamp(outcome.transferScore, 0, 1);
    const reward = clamp(0.5 + (followup - baseline) * 0.5, 0, 1);
    const transferAdjustedReward = transfer === null ? reward : 0.7 * reward + 0.3 * transfer;
    let update = null;
    if (exposure.randomized) {
      // MEMORY_OFF exposures carry an all-zero feature vector and estimate the
      // baseline outcome; MEMORY_ON exposures estimate the added value of memory.
      update = this.valueModel.update(exposure.featureVector, transferAdjustedReward, exposure.propensity);
    }
    const record = {
      id: outcome.id ?? randomUUID(),
      exposureId: exposure.id,
      baselineScore: baseline,
      followupScore: followup,
      transferScore: transfer,
      reward: transferAdjustedReward,
      policyUpdated: Boolean(update),
      policyUpdate: update,
      assessedAt: outcome.assessedAt ? new Date(outcome.assessedAt).toISOString() : new Date().toISOString(),
    };
    this.outcomes.set(record.id, record);
    return record;
  }

  /** @param {string} userId */
  getSnapshot(userId) {
    const episodes = [...this.episodes.values()].filter((item) => item.userId === userId);
    const beliefs = [...this.beliefs.values()].filter((item) => item.userId === userId);
    return {
      episodes: episodes.map((item) => structuredClone(item)),
      beliefs: beliefs.map((item) => structuredClone(item)),
      activeEpisodeCount: episodes.filter((item) => item.status !== "ARCHIVED").length,
      valueModel: this.valueModel.toJSON(),
    };
  }

  /** @param {any} episode @param {Array<any>} peers @param {string[]} relatedConceptKeys */
  #linkAssociations(episode, peers, relatedConceptKeys) {
    const related = new Set(episode.relatedConceptKeys);
    for (const peer of peers) {
      const similarity = jaccardSimilarity(episode.text, peer.text);
      const sameConcept = peer.conceptKey === episode.conceptKey;
      if (sameConcept || similarity >= 0.12 || related.has(peer.conceptKey)) {
        addLink(this.associations, episode.id, peer.id);
        addLink(this.associations, peer.id, episode.id);
      }
    }
    for (const conceptKey of relatedConceptKeys) episode.relatedConceptKeys.push(normalizeConceptKey(conceptKey));
  }

  /** @param {string} userId */
  #enforceActiveBudget(userId) {
    const active = [...this.episodes.values()]
      .filter((episode) => episode.userId === userId && episode.status !== "ARCHIVED")
      .sort((a, b) => b.retentionScore - a.retentionScore || b.createdAt.localeCompare(a.createdAt));
    for (const episode of active.slice(this.maxActiveEpisodes)) episode.status = "ARCHIVED";
  }
}

/** @param {string} userId @param {string} conceptKey @param {string} [conceptName] */
function createBelief(userId, conceptKey, conceptName) {
  return {
    userId,
    conceptKey,
    conceptName: conceptName ?? conceptKey,
    mastery: { alpha: 1, beta: 1 },
    masteryMean: 0.5,
    variance: betaVariance({ alpha: 1, beta: 1 }),
    uncertainty: 1,
    effectiveEvidence: 0,
    evidenceIds: [],
    misconceptions: [],
    updatedAt: new Date().toISOString(),
  };
}

/** @param {any} belief @param {any} episode @param {boolean} correct @param {number} difficulty @param {number} assistance */
function updateMisconception(belief, episode, correct, difficulty, assistance) {
  let hypothesis = belief.misconceptions.find((/** @type {any} */ item) => item.label === episode.misconceptionLabel);
  if (!hypothesis) {
    hypothesis = {
      label: episode.misconceptionLabel,
      support: 0,
      contradiction: 0,
      confidence: 0.5,
      status: "PROVISIONAL",
      evidenceIds: [],
      supportingSessionIds: [],
      contradictingSessionIds: [],
    };
    belief.misconceptions.push(hypothesis);
  }
  const sessionId = episode.sessionId ?? episode.id;
  const weight = (0.55 + 0.45 * difficulty) * (1 - 0.5 * assistance);
  if (correct && difficulty >= 0.65 && assistance <= 0.15) {
    hypothesis.contradiction += weight;
    hypothesis.contradictingSessionIds.push(sessionId);
  } else if (!correct) {
    hypothesis.support += weight;
    hypothesis.supportingSessionIds.push(sessionId);
  }
  hypothesis.evidenceIds.push(episode.id);
  hypothesis.confidence = (hypothesis.support + 1) / (hypothesis.support + hypothesis.contradiction + 2);
}

/** @param {number|undefined} bloom */
function bloomToDifficulty(bloom) {
  return clamp(((bloom ?? 3) - 1) / 5, 0, 1);
}

/** @param {Map<string,string[]>} graph @param {string} left @param {string} right */
function addLink(graph, left, right) {
  const values = graph.get(left) ?? [];
  if (!values.includes(right)) values.push(right);
  graph.set(left, values);
}

/** @param {Array<{features?:Record<string,number>}>} retrieved */
function averageFeatures(retrieved) {
  const keys = ["surprise", "novelty", "diagnosticValue", "difficulty", "independentEvidence", "recurrence"];
  const result = Object.fromEntries(keys.map((key) => [key, 0]));
  if (!retrieved.length) return result;
  for (const item of retrieved) for (const key of keys) result[key] += item.features?.[key] ?? 0;
  for (const key of keys) result[key] /= retrieved.length;
  return result;
}

/** @param {Array<any>} episodes @param {any} belief */
function formatMemoryContext(episodes, belief) {
  if (!episodes.length) return "";
  const memoryLines = episodes.map((episode, index) =>
    `${index + 1}. [${episode.correct ? "prior success" : "prior difficulty"}; evidence ${episode.id}] ${episode.question}\n   Learner response: ${episode.answer}\n   Tutor feedback: ${episode.feedback || "none recorded"}`,
  );
  const misconceptions = belief.misconceptions
    .filter((/** @type {any} */ item) => item.status !== "RESOLVED")
    .map((/** @type {any} */ item) => `${item.label} (${item.status.toLowerCase()}, evidence confidence ${item.confidence.toFixed(2)})`);
  return [
    `Current learner-state estimate for ${belief.conceptName}: mastery=${belief.masteryMean.toFixed(2)}, uncertainty=${belief.uncertainty.toFixed(2)}. This is an estimate, not ground truth.`,
    ...(misconceptions.length ? [`Provisional misconception hypotheses: ${misconceptions.join("; ")}. Treat them as hypotheses and verify them with the learner.`] : []),
    "Relevant learning episodes (preserve evidence context; do not assume a past error is still present):",
    ...memoryLines,
  ].join("\n");
}
