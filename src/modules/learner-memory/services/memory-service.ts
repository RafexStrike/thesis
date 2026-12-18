import { Types } from "mongoose";
import { normalizeConceptName } from "../../common/utils/normalize-concept-name.js";
import { LearningEpisode } from "../models/LearningEpisode.js";
import { LearnerBelief } from "../models/LearnerBelief.js";
import { MemoryAssociation } from "../models/MemoryAssociation.js";
import { MemoryAssignment } from "../models/MemoryAssignment.js";
import { MemoryExposure } from "../models/MemoryExposure.js";
import { MemoryOutcome } from "../models/MemoryOutcome.js";
import { MemoryPolicyState } from "../models/MemoryPolicyState.js";
import { MemoryValueModel } from "../core/value-model.js";
import { retrieveMemories } from "../core/retrieval.js";
import { jaccardSimilarity, normalizeConceptKey } from "../core/text.js";

const POLICY_SCOPE = "global-v1";
const DEFAULT_WEIGHTS = {
  surprise: 0.22,
  novelty: 0.18,
  diagnosticValue: 0.22,
  difficulty: 0.12,
  independentEvidence: 0.16,
  recurrence: 0.10,
};

/**
 * Record an immutable episode after the tutor evaluates an attempt, then update
 * the learner's Bayesian concept state. This function is best-effort at call
 * sites: a memory write must never prevent the learner from receiving feedback.
 */
export async function captureLearningAttempt(input: {
  attemptId: string;
  userId: string;
  planId: string;
  nodeId: string;
  conceptName: string;
  question: string;
  answer: string;
  feedback: string;
  correct: boolean;
  bloomLevel: number;
  assistance?: number;
  misconceptionLabel?: string;
  contradictedMisconceptionLabels?: string[];
  sessionId?: string;
  relatedConceptNames?: string[];
}) {
  if (!Types.ObjectId.isValid(input.userId) || !Types.ObjectId.isValid(input.planId)) {
    throw new Error("Memory capture requires valid user and plan identifiers.");
  }
  const conceptKey = normalizeConceptKey(normalizeConceptName(input.conceptName));
  const existing = await LearningEpisode.findOne({ userId: input.userId, eventId: input.attemptId });
  if (existing) {
    const existingBelief = await LearnerBelief.findOne({ userId: input.userId, conceptKey }).select("evidenceIds").lean();
    const alreadyApplied = (existingBelief?.evidenceIds ?? []).some((id) => id.toString() === existing._id.toString());
    if (alreadyApplied) return existing;
    // Recover a prior partial write: if the immutable episode exists but the
    // learner-state update did not complete, continue the idempotent pipeline.
  }
  // Without an explicit session identifier, use the plan as a conservative session boundary.
  // This prevents repeated attempts in one plan from falsely counting as independent sessions.
  const sessionId = input.sessionId ?? `plan:${input.planId}`;
  const previous = await LearningEpisode.find({ userId: input.userId, conceptKey, eventId: { $ne: input.attemptId } })
    .sort({ createdAt: -1 }).limit(400).lean();
  const relatedKeys = (input.relatedConceptNames ?? []).map((name) => normalizeConceptKey(normalizeConceptName(name))).filter(Boolean);
  const relatedEpisodes = relatedKeys.length
    ? await LearningEpisode.find({ userId: input.userId, conceptKey: { $in: relatedKeys }, status: { $in: ["ACTIVE", "PROVISIONAL", "CONSOLIDATED"] } }).sort({ createdAt: -1 }).limit(80).lean()
    : [];
  const priorMastery = await LearnerBelief.findOne({ userId: input.userId, conceptKey }).lean();
  const masteryMean = priorMastery?.masteryMean ?? 0.5;
  const masteryAlphaBefore = priorMastery?.masteryAlpha ?? 1;
  const masteryBetaBefore = priorMastery?.masteryBeta ?? 1;
  const difficulty = clamp((input.bloomLevel - 1) / 5, 0, 1);
  const assistance = clamp(input.assistance ?? 0, 0, 1);
  const content = [input.question, input.answer, input.feedback].join("\n");
  const maxSimilarity = previous.reduce((max, item) => Math.max(max, jaccardSimilarity(content, item.text)), 0);
  const novelty = 1 - maxSimilarity;
  const sameSessionRepeatCount = previous.filter((item) => item.sessionId === sessionId).length;
  const surprise = Math.abs((input.correct ? 1 : 0) - masteryMean);
  const diagnosticValue = input.correct
    ? (masteryMean < 0.45 ? 0.45 : 0.18) + difficulty * 0.12
    : 0.48 + difficulty * 0.36 + (input.answer.length > 45 ? 0.12 : 0);
  const recurrence = clamp(previous.length / 4, 0, 1);
  const features = {
    surprise: clamp(surprise, 0, 1),
    novelty: clamp(novelty, 0, 1),
    diagnosticValue: clamp(diagnosticValue, 0, 1),
    difficulty,
    independentEvidence: 1 - assistance,
    recurrence,
  };
  const policyState = await getPolicyState();
  const model = new MemoryValueModel(policyState);
  const predictedUtility = model.predict(features);
  const salience = clamp(
    0.30 * features.surprise + 0.25 * features.diagnosticValue + 0.20 * features.novelty +
    0.15 * difficulty + 0.10 * features.independentEvidence,
    0,
    1,
  );
  const retentionScore = 0.58 * salience + 0.42 * predictedUtility;
  const singletonCritical = previous.length === 0 && salience >= 0.74 && difficulty >= 0.65;
  const status = retentionScore >= 0.57 || singletonCritical ? (singletonCritical ? "PROVISIONAL" : "ACTIVE") : "ARCHIVED";

  const priorAlpha = masteryAlphaBefore;
  const priorBeta = masteryBetaBefore;
  const evidenceWeight = (1 - 0.65 * assistance) * (0.65 + 0.35 * difficulty) *
    (0.40 + 0.60 * novelty) / (1 + 0.30 * sameSessionRepeatCount);
  const masteryAlpha = priorAlpha + (input.correct ? evidenceWeight : 0);
  const masteryBeta = priorBeta + (input.correct ? 0 : evidenceWeight);
  const total = masteryAlpha + masteryBeta;
  const effectiveEvidence = total - 2;
  const masteryVariance = (masteryAlpha * masteryBeta) / (total * total * (total + 1));

  const episode = existing ?? await LearningEpisode.create({
    eventId: input.attemptId,
    userId: input.userId,
    planId: input.planId,
    nodeId: input.nodeId,
    sessionId,
    conceptKey,
    conceptName: input.conceptName,
    question: input.question,
    answer: input.answer,
    reasoning: "",
    feedback: input.feedback,
    text: content,
    correct: input.correct,
    difficulty,
    assistance,
    masteryEvidenceWeight: evidenceWeight,
    masteryBefore: { alpha: priorAlpha, beta: priorBeta, mean: priorAlpha / (priorAlpha + priorBeta) },
    masteryAfter: { alpha: masteryAlpha, beta: masteryBeta, mean: masteryAlpha / total },
    misconceptionLabel: input.misconceptionLabel,
    relatedConceptKeys: relatedKeys,
    features,
    salience,
    predictedUtility,
    retentionScore,
    status,
  });

  const historyIds = [...previous.map((item) => item._id), episode._id];
  const misconceptions = priorMastery?.misconceptions ? [...priorMastery.misconceptions] : [];
  if (input.correct && difficulty >= 0.75 && assistance <= 0.15) {
    const contradictedLabels = new Set((input.contradictedMisconceptionLabels ?? []).map(normalizeConceptKey));
    for (const hypothesis of misconceptions as any[]) {
      if (hypothesis.status === "RESOLVED" || !contradictedLabels.has(hypothesis.label)) continue;
      const contradictionWeight = 0.30 * difficulty;
      hypothesis.contradiction += contradictionWeight;
      hypothesis.evidenceIds.push(episode._id);
      hypothesis.contradictingSessionIds.push(sessionId);
      hypothesis.confidence = (hypothesis.support + 1) / (hypothesis.support + hypothesis.contradiction + 2);
    }
  }
  if (input.misconceptionLabel && !input.correct) {
    const label = normalizeConceptKey(input.misconceptionLabel);
    const existingHypothesis = misconceptions.find((item: any) => item.label === label);
    const supportWeight = (0.55 + 0.45 * difficulty) * (1 - 0.5 * assistance);
    if (existingHypothesis) {
      existingHypothesis.status = "PROVISIONAL";
      existingHypothesis.support += supportWeight;
      existingHypothesis.confidence = (existingHypothesis.support + 1) /
        (existingHypothesis.support + existingHypothesis.contradiction + 2);
      existingHypothesis.evidenceIds.push(episode._id);
      existingHypothesis.supportingSessionIds.push(sessionId);
    } else {
      misconceptions.push({
        label,
        support: supportWeight,
        contradiction: 0,
        confidence: (supportWeight + 1) / (supportWeight + 2),
        status: "PROVISIONAL",
        evidenceIds: [episode._id],
        supportingSessionIds: [sessionId],
        contradictingSessionIds: [],
      });
    }
  }
  await LearnerBelief.findOneAndUpdate(
    { userId: input.userId, conceptKey },
    {
      $set: {
        conceptName: input.conceptName,
        masteryAlpha,
        masteryBeta,
        effectiveEvidence,
        masteryMean: masteryAlpha / total,
        masteryVariance,
        uncertainty: 1 - clamp(effectiveEvidence / (effectiveEvidence + 4), 0, 1),
        misconceptions,
      },
      $addToSet: { evidenceIds: { $each: historyIds } },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const peers = [
    ...previous.map((item) => ({ item, relationType: "SAME_CONCEPT" as const, base: 0.68 })),
    ...relatedEpisodes.map((item) => ({ item, relationType: "RELATED_CONCEPT" as const, base: 0.42 })),
  ];
  if (peers.length) {
    const associationDocs = peers
      .filter(({ item }) => item._id.toString() !== episode._id.toString())
      .flatMap(({ item, relationType, base }) => {
        const strength = Math.min(1, base + 0.32 * jaccardSimilarity(content, item.text));
        return [
          { updateOne: { filter: { userId: input.userId, fromEpisodeId: episode._id, toEpisodeId: item._id }, update: { $setOnInsert: { userId: input.userId, fromEpisodeId: episode._id, toEpisodeId: item._id, relationType, strength } }, upsert: true } },
          { updateOne: { filter: { userId: input.userId, fromEpisodeId: item._id, toEpisodeId: episode._id }, update: { $setOnInsert: { userId: input.userId, fromEpisodeId: item._id, toEpisodeId: episode._id, relationType, strength } }, upsert: true } },
        ];
      });
    if (associationDocs.length) await MemoryAssociation.bulkWrite(associationDocs, { ordered: false });
  }
  await enforceActiveMemoryBudget(input.userId, 500);
  return episode;
}

/** Retrieve memory and log exactly what the tutor was shown. */
export async function prepareTutorMemory(input: {
  userId: string;
  planId: string;
  nodeId: string;
  conceptName: string;
  topic: string;
  query: string;
  limit?: number;
}) {
  const conceptKey = normalizeConceptKey(normalizeConceptName(input.conceptName));
  const assignmentKey = `user:${input.userId}`;
  const experiment = process.env.MEMORY_EXPERIMENT?.trim().toLowerCase() === "true";
  const controlRate = clamp(Number(process.env.MEMORY_CONTROL_RATE ?? 0.1), 0.05, 0.5);
  const assignment = experiment
    ? await getOrCreateAssignment({
      assignmentKey,
      userId: input.userId,
      planId: input.planId,
      nodeId: input.nodeId,
      controlRate,
    })
    : null;
  const memoryOn = assignment ? assignment.arm === "MEMORY_ON" : true;
  const propensity = assignment?.propensity ?? 1;

  let episodeDocs: any[] = [];
  let belief: any = null;
  let policyState: any = null;
  if (memoryOn) {
    [episodeDocs, belief, policyState] = await Promise.all([
      LearningEpisode.find({ userId: input.userId, status: { $in: ["ACTIVE", "PROVISIONAL", "CONSOLIDATED"] } })
        .sort({ retentionScore: -1, createdAt: -1 }).limit(500).lean(),
      LearnerBelief.findOne({ userId: input.userId, conceptKey }).lean(),
      getPolicyState(),
    ]);
  }
  const episodeIds = episodeDocs.map((episode) => episode._id);
  const associationDocs = episodeIds.length
    ? await MemoryAssociation.find({ userId: input.userId, fromEpisodeId: { $in: episodeIds }, strength: { $gte: 0.35 } }).lean()
    : [];
  const associationMap = new Map<string, string[]>();
  for (const association of associationDocs) {
    const key = association.fromEpisodeId.toString();
    const values = associationMap.get(key) ?? [];
    values.push(association.toEpisodeId.toString());
    associationMap.set(key, values);
  }
  const model = new MemoryValueModel(policyState);
  const candidates = episodeDocs.map((episode) => ({
    id: episode._id.toString(),
    text: episode.text,
    conceptKey: episode.conceptKey,
    createdAt: episode.createdAt,
    features: episode.features,
    associations: associationMap.get(episode._id.toString()) ?? [],
  }));
  const retrieved = memoryOn ? retrieveMemories(candidates, input.query, {
    conceptKey,
    limit: input.limit ?? 4,
    valuePredictor: (features) => model.predict(features),
  }) : [];
  const featureVector = averageFeatureVectors(retrieved);
  const exposure = await MemoryExposure.create({
    userId: input.userId,
    planId: input.planId,
    nodeId: input.nodeId,
    conceptKey,
    assignmentKey,
    ...(assignment?._id ? { assignmentId: assignment._id } : {}),
    query: input.query,
    arm: memoryOn ? "MEMORY_ON" : "MEMORY_OFF",
    propensity,
    randomized: Boolean(assignment?.randomized),
    episodeIds: retrieved.map((item) => new Types.ObjectId(item.id)),
    featureVector,
  });

  const misconceptionLines = (belief?.misconceptions ?? [])
    .filter((item: any) => item.status !== "RESOLVED")
    .map((item: any) => `- ${item.label} [${item.status.toLowerCase()}, evidence confidence ${Number(item.confidence).toFixed(2)}]`);
  const memoryLines = retrieved.map((item, index) => {
    const episode = episodeDocs.find((candidate) => candidate._id.toString() === item.id);
    return `${index + 1}. [${episode?.correct ? "prior success" : "prior difficulty"}; evidence ${item.id}] ${episode?.question ?? ""}\n   Learner response: ${episode?.answer ?? item.text}\n   Tutor feedback: ${episode?.feedback ?? "none recorded"}`;
  });
  const contextText = memoryOn && (belief || retrieved.length)
    ? [
      `Learner-state estimate for ${input.conceptName}: mastery=${Number(belief?.masteryMean ?? 0.5).toFixed(2)}, uncertainty=${Number(belief?.uncertainty ?? 1).toFixed(2)}. This estimate is uncertain, not ground truth.`,
      ...(misconceptionLines.length ? ["Provisional misconception hypotheses (verify rather than assume):", ...misconceptionLines] : []),
      ...(memoryLines.length ? ["Relevant learning episodes; do not assume a past error is still present:", ...memoryLines] : []),
    ].join("\n")
    : "";
  return { contextText, exposureId: exposure._id.toString(), memoryOn, retrievedCount: retrieved.length };
}

/**
 * Record a delayed, independently scored assessment. Policy learning is enabled
 * only when explicitly opted in and only for randomized MEMORY_ON/MEMORY_OFF assignments.
 */
export async function attachAttemptToMemoryExposure(exposureId: string, attemptId: string) {
  if (!Types.ObjectId.isValid(exposureId) || !Types.ObjectId.isValid(attemptId)) return;
  await MemoryExposure.updateOne({ _id: exposureId }, { $set: { attemptLogId: attemptId } });
}

export async function recordDelayedLearningOutcome(input: {
  exposureId: string;
  baselineScore: number;
  followupScore: number;
  transferScore?: number;
}) {
  if (!Types.ObjectId.isValid(input.exposureId)) throw new Error("Invalid memory exposure id.");
  const exposure = await MemoryExposure.findById(input.exposureId).lean();
  if (!exposure) throw new Error("Memory exposure not found.");

  const baselineScore = clamp(input.baselineScore, 0, 1);
  const followupScore = clamp(input.followupScore, 0, 1);
  const transferScore = input.transferScore === undefined ? undefined : clamp(input.transferScore, 0, 1);
  const immediateReward = clamp(0.5 + (followupScore - baselineScore) * 0.5, 0, 1);
  const normalizedReward = transferScore === undefined
    ? immediateReward
    : 0.7 * immediateReward + 0.3 * transferScore;

  // Insert the outcome before training. The unique exposureId index makes
  // repeated submissions idempotent, and policy training can be retried later.
  let outcome = await MemoryOutcome.findOne({ exposureId: exposure._id });
  if (!outcome) {
    try {
      outcome = await MemoryOutcome.create({
        exposureId: exposure._id,
        userId: exposure.userId,
        conceptKey: exposure.conceptKey,
        baselineScore,
        followupScore,
        ...(transferScore !== undefined ? { transferScore } : {}),
        normalizedReward,
        policyUpdated: false,
      });
    } catch (error) {
      if ((error as { code?: number })?.code !== 11000) throw error;
      outcome = await MemoryOutcome.findOne({ exposureId: exposure._id });
      if (!outcome) throw error;
    }
  }

  const policyLearningEnabled = process.env.MEMORY_POLICY_LEARNING?.trim().toLowerCase() === "true";
  if (exposure.randomized && policyLearningEnabled && !outcome.policyUpdated) {
    await updatePolicyForOutcome({
      outcomeId: outcome._id.toString(),
      features: exposure.featureVector as Record<string, number>,
      reward: outcome.normalizedReward,
      propensity: exposure.propensity,
    });
    outcome = await MemoryOutcome.findOneAndUpdate(
      { _id: outcome._id, policyUpdated: false },
      { $set: { policyUpdated: true } },
      { new: true },
    ) ?? outcome;
  }
  return outcome;
}

/**
 * Apply one outcome to the online value model exactly once. `updates` is used
 * as an optimistic concurrency version, while processedOutcomeIds provides
 * idempotency if a process crashes after updating the policy but before the
 * corresponding MemoryOutcome document is marked policyUpdated.
 */
async function updatePolicyForOutcome(input: {
  outcomeId: string;
  features: Record<string, number>;
  reward: number;
  propensity: number;
}) {
  await MemoryPolicyState.findOneAndUpdate(
    { scope: POLICY_SCOPE },
    { $setOnInsert: { scope: POLICY_SCOPE, weights: DEFAULT_WEIGHTS, bias: 0, learningRate: 0.025, updates: 0, processedOutcomeIds: [] } },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  for (let attempt = 0; attempt < 12; attempt += 1) {
    const state = await MemoryPolicyState.findOne({ scope: POLICY_SCOPE }).lean();
    if (!state) throw new Error("Memory policy state could not be initialized.");
    if ((state.processedOutcomeIds ?? []).includes(input.outcomeId)) return;

    const model = new MemoryValueModel(state);
    model.update(input.features, input.reward, input.propensity);
    const updated = await MemoryPolicyState.findOneAndUpdate(
      {
        scope: POLICY_SCOPE,
        updates: state.updates ?? 0,
        processedOutcomeIds: { $ne: input.outcomeId },
      },
      {
        $set: {
          weights: model.weights,
          bias: model.bias,
          learningRate: model.learningRate,
          updates: model.updates,
        },
        $addToSet: { processedOutcomeIds: input.outcomeId },
      },
      { new: true },
    ).lean();
    if (updated) return;
  }
  throw new Error("Could not update memory value policy after repeated concurrent writes; retry the outcome later.");
}

/** Slow-path replay: make hypothesis status depend on independent evidence. */
export async function consolidateLearnerMemory(userId: string, conceptKey?: string) {
  const filter: Record<string, unknown> = { userId };
  if (conceptKey) filter.conceptKey = normalizeConceptKey(conceptKey);
  const beliefs = await LearnerBelief.find(filter);
  let hypothesesActivated = 0;
  let hypothesesResolved = 0;
  for (const belief of beliefs) {
    const consolidateEpisodeIds = new Set<string>();
    for (const hypothesis of belief.misconceptions) {
      const posterior = (hypothesis.support + 1) / (hypothesis.support + hypothesis.contradiction + 2);
      const supportCount = new Set(hypothesis.supportingSessionIds).size;
      const contradictionCount = new Set(hypothesis.contradictingSessionIds).size;
      hypothesis.confidence = posterior;
      if (supportCount >= 2 && posterior >= 0.70) {
        if (hypothesis.status !== "ACTIVE") hypothesesActivated += 1;
        hypothesis.status = "ACTIVE";
        for (const evidenceId of hypothesis.evidenceIds) consolidateEpisodeIds.add(evidenceId.toString());
      } else if (contradictionCount >= 2 && posterior <= 0.30) {
        if (hypothesis.status !== "RESOLVED") hypothesesResolved += 1;
        hypothesis.status = "RESOLVED";
      } else {
        hypothesis.status = "PROVISIONAL";
      }
    }
    belief.consolidatedAt = new Date();
    await belief.save();
    if (consolidateEpisodeIds.size) {
      await LearningEpisode.updateMany(
        { _id: { $in: [...consolidateEpisodeIds] }, userId, status: { $in: ["ACTIVE", "PROVISIONAL"] } },
        { $set: { status: "CONSOLIDATED" } },
      );
    }
  }

  // Re-score active memories with the latest outcome-trained value estimator.
  // This is deliberately part of slow consolidation, not the latency-sensitive
  // learner-response path.
  const policyState = await getPolicyState();
  const valueModel = new MemoryValueModel(policyState);
  const episodesToRevalue = await LearningEpisode.find({
    userId,
    status: { $in: ["ACTIVE", "PROVISIONAL", "CONSOLIDATED"] },
  }).select("_id features salience").lean();
  if (episodesToRevalue.length) {
    const operations = episodesToRevalue.map((episode) => {
      // const predictedUtility = valueModel.predict(episode.features as Record<string, number>);
      // chnaged to according to what the AI said:
      const predictedUtility = valueModel.predict({
        ...episode.features,
      });
      return {
        updateOne: {
          filter: { _id: episode._id, userId },
          update: { $set: { predictedUtility, retentionScore: clamp(0.58 * episode.salience + 0.42 * predictedUtility, 0, 1) } },
        },
      };
    });
    await LearningEpisode.bulkWrite(operations, { ordered: false });
  }
  await enforceActiveMemoryBudget(userId, 500);
  return { conceptsConsolidated: beliefs.length, hypothesesActivated, hypothesesResolved, episodesRevalued: episodesToRevalue.length };
}

async function getOrCreateAssignment(input: {
  assignmentKey: string;
  userId: string;
  planId: string;
  nodeId: string;
  controlRate: number;
}) {
  const existing = await MemoryAssignment.findOne({ assignmentKey: input.assignmentKey }).lean();
  if (existing) return existing;
  const memoryOn = Math.random() >= input.controlRate;
  try {
    return await MemoryAssignment.findOneAndUpdate(
      { assignmentKey: input.assignmentKey },
      {
        $setOnInsert: {
          assignmentKey: input.assignmentKey,
          userId: new Types.ObjectId(input.userId),
          planId: new Types.ObjectId(input.planId),
          nodeId: input.nodeId,
          arm: memoryOn ? "MEMORY_ON" : "MEMORY_OFF",
          propensity: memoryOn ? 1 - input.controlRate : input.controlRate,
          randomized: true,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true },
    ).lean();
  } catch (error) {
    // Concurrent first requests may race on the unique assignment key. Re-read
    // the winner rather than allowing two learners/turns to receive different arms.
    if ((error as { code?: number })?.code !== 11000) throw error;
    const winner = await MemoryAssignment.findOne({ assignmentKey: input.assignmentKey }).lean();
    if (!winner) throw error;
    return winner;
  }
}

async function getPolicyState() {
  const state = await MemoryPolicyState.findOne({ scope: POLICY_SCOPE }).lean();
  return state ?? { weights: DEFAULT_WEIGHTS, bias: 0, learningRate: 0.025, updates: 0 };
}

function averageFeatureVectors(items: Array<{ features?: Record<string, number> }>) {
  const keys = Object.keys(DEFAULT_WEIGHTS);
  const result: Record<string, number> = Object.fromEntries(keys.map((key) => [key, 0]));
  if (!items.length) return result;
  for (const item of items) for (const key of keys) result[key] += item.features?.[key] ?? 0;
  for (const key of keys) result[key] /= items.length;
  return result;
}

async function enforceActiveMemoryBudget(userId: string, limit: number) {
  const excess = await LearningEpisode.find({
    userId,
    status: { $in: ["ACTIVE", "PROVISIONAL", "CONSOLIDATED"] },
  })
    .sort({ retentionScore: -1, createdAt: -1 })
    .skip(limit)
    .select("_id")
    .lean();
  if (excess.length) {
    await LearningEpisode.updateMany(
      { _id: { $in: excess.map((item) => item._id) } },
      { $set: { status: "ARCHIVED" } },
    );
  }
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
}
