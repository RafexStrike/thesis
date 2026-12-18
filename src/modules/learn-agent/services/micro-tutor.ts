import { Types } from "mongoose";
import { normalizeConceptName } from "../../common/utils/normalize-concept-name.js";
import { User } from "../../auth/models/User.js";
import { AttemptLog } from "../models/AttemptLog.js";
import { Plan } from "../../plan-agent/models/Plan.js";
import { PlanNode } from "../../plan-agent/models/PlanNode.js";
import { UserMastery } from "../../plan-agent/models/UserMastery.js";
import { recordTelemetryEvent } from "../../telemetry/services/telemetry-logger.js";
import type {
  GeneratedTutorTurn,
  LearnerEvaluationPromptInput,
  LearnerTurnEvaluation,
  MicroLessonPayload,
} from "../types/tutor.js";
import type { WmlAssessment } from "../types/wml.js";
import { calculateCognitiveEfficiency } from "../utils/cognitive-efficiency.js";
import { DEFAULT_WML_CAPACITY } from "../utils/wml-calculator.js";
import { countTransitiveAncestors } from "../utils/outer-fringe-selector.js";
import {
  getLearnerEvaluationPrompt,
  getMicroLessonPrompt,
} from "../utils/tutor-prompts.js";
import { assessNodeTurnWml, preGateIntrinsicLoad } from "./wml-interceptor.js";
import { requestGeminiJson as requestGeminiJsonShared } from "../../../shared/utils/gemini-client.js";
import { attachAttemptToMemoryExposure, captureLearningAttempt, prepareTutorMemory } from "../../learner-memory/services/memory-service.js";
import { LearnerBelief } from "../../learner-memory/models/LearnerBelief.js";

export async function loadLearningNodeState(
  planId: string,
  userId: string,
  nodeId: string,
): Promise<{
  capacityThreshold: number;
  attemptCount: number;
  wmlSamples: number[];
  previousAttempt?: string;
  tutorFeedback?: string;
}> {
  const [plan, learner, node] = await Promise.all([
    Plan.findOne({ _id: planId, userId }),
    User.findById(userId).select("capacityThreshold"),
    PlanNode.findOne({ _id: nodeId, planId }),
  ]);
  if (!plan || !learner || !node) {
    throw new Error("Learning state could not be loaded for the authenticated plan owner.");
  }
  const [attemptHistory, latestLoggedAttempt] = await Promise.all([
    getNodeAttemptHistory({
      userId,
      planId,
      nodeId,
      conceptKey: normalizeConceptName(node.conceptName),
    }),
    AttemptLog.findOne({ userId, planId, nodeId }).sort({ attemptNumber: -1 }).select("attemptNumber"),
  ]);
  const latestFailedAttempt = attemptHistory.find((attempt) => !attempt.isCorrect);
  const legacyFailedAttempt = [...(node.attempts ?? [])].reverse().find((attempt) => !attempt.passed);
  const previousAttempt = latestFailedAttempt?.userAnswer ?? legacyFailedAttempt?.learnerAnswer ?? node.lastAttempt;
  const tutorFeedback = latestFailedAttempt?.tutorFeedback ?? legacyFailedAttempt?.tutorFeedback ?? node.lastTutorFeedback;
  return {
    capacityThreshold: learner.capacityThreshold ?? DEFAULT_WML_CAPACITY,
    attemptCount: Math.max(node.attemptCount ?? 0, latestLoggedAttempt?.attemptNumber ?? 0),
    wmlSamples: [...(node.wmlSamples ?? [])],
    ...(previousAttempt !== undefined ? { previousAttempt } : {}),
    ...(tutorFeedback !== undefined ? { tutorFeedback } : {}),
  };
}

export async function getNodeAttemptHistory(params: {
  userId: string;
  planId: string;
  nodeId: string;
  conceptKey: string;
}) {
  const [nodeAttempts, priorConceptMistakes] = await Promise.all([
    AttemptLog.find({
      userId: params.userId,
      planId: params.planId,
      nodeId: params.nodeId,
    }).sort({ createdAt: -1 }).limit(5),
    AttemptLog.find({
      userId: params.userId,
      conceptKey: normalizeConceptName(params.conceptKey),
      planId: { $ne: params.planId },
      isCorrect: false,
    }).sort({ createdAt: -1 }).limit(5),
  ]);
  const attempts = new Map<string, (typeof nodeAttempts)[number]>();
  for (const attempt of [...nodeAttempts, ...priorConceptMistakes]) {
    attempts.set(attempt._id.toString(), attempt);
  }
  return [...attempts.values()].sort(
    (left, right) => right.createdAt.getTime() - left.createdAt.getTime(),
  );
}

async function requestGeminiJson(
  prompt: string,
  apiKey: string,
  context: string,
): Promise<Record<string, unknown>> {
  return requestGeminiJsonShared({ prompt, apiKey, context });
}

function parseLesson(payload: Record<string, unknown>): MicroLessonPayload {
  const fields = ["explanation", "checkQuestion", "expectedCriteria"] as const;
  for (const field of fields) {
    if (typeof payload[field] !== "string" || !payload[field].trim()) {
      throw new Error(`Gemini lesson must include a non-empty ${field} string.`);
    }
  }
  return {
    explanation: (payload.explanation as string).trim(),
    checkQuestion: (payload.checkQuestion as string).trim(),
    expectedCriteria: (payload.expectedCriteria as string).trim(),
  };
}

async function generateLesson(
  params: Parameters<typeof getMicroLessonPrompt>[0],
  apiKey: string,
): Promise<MicroLessonPayload> {
  return parseLesson(
    await requestGeminiJson(getMicroLessonPrompt(params), apiKey, "micro-lesson"),
  );
}

async function verifyPlanAndNode(params: {
  planId: string;
  userId: string;
  nodeId: string;
}) {
  if (!Types.ObjectId.isValid(params.planId)) {
    throw new Error("A valid plan ObjectId is required for the Micro-Tutor.");
  }
  if (!Types.ObjectId.isValid(params.userId)) {
    throw new Error("A valid authenticated user ObjectId is required for the Micro-Tutor.");
  }
  if (!Types.ObjectId.isValid(params.nodeId)) {
    throw new Error("A valid plan node ObjectId is required for the Micro-Tutor.");
  }
  const planExists = await Plan.exists({ _id: params.planId, userId: params.userId });
  if (!planExists) throw new Error("Plan not found for the authenticated user.");
  const [plan, node, learner] = await Promise.all([
    Plan.findOne({ _id: params.planId, userId: params.userId }),
    PlanNode.findOne({ _id: params.nodeId, planId: params.planId }),
    User.findById(params.userId).select("capacityThreshold"),
  ]);
  if (!plan) throw new Error("Plan not found for the authenticated user.");
  if (!node) throw new Error("Plan node not found in the authenticated user's plan.");
  return { plan, node, learner };
}

export async function prepareNodeLesson(params: {
  planId: string;
  userId: string;
  nodeId: string;
  apiKey: string;
  capacityThreshold?: number;
  previousAttempt?: string;
  tutorFeedback?: string;
  scaffoldingDirectives?: string[];
}): Promise<GeneratedTutorTurn> {
  const startedAt = Date.now();
  const { plan, node, learner } = await verifyPlanAndNode(params);
  const effectiveCapacity =
    params.capacityThreshold ?? learner?.capacityThreshold ?? DEFAULT_WML_CAPACITY;
  if (node.status === "PENDING" || node.status === "QUEUED") {
    node.status = "IN_PROGRESS";
    await node.save();
  }

  const attemptHistory = await getNodeAttemptHistory({
    userId: params.userId,
    planId: params.planId,
    nodeId: params.nodeId,
    conceptKey: normalizeConceptName(node.conceptName),
  });
  const priorMistakes = attemptHistory.filter((attempt) => !attempt.isCorrect).slice(0, 5);
  const latestFailedAttempt = priorMistakes[0];
  const latestLegacyFailure = [...(node.attempts ?? [])].reverse().find((attempt) => !attempt.passed);
  const previousAttempt = params.previousAttempt ?? latestFailedAttempt?.userAnswer ?? latestLegacyFailure?.learnerAnswer;
  const tutorFeedback = params.tutorFeedback ?? latestFailedAttempt?.tutorFeedback ?? latestLegacyFailure?.tutorFeedback;

  const planNodes = await PlanNode.find({ planId: params.planId });
  const graphNodes = planNodes.map((candidate) => ({
    nodeId: candidate._id.toString(),
    conceptName: candidate.conceptName,
    bloomLevel: candidate.bloomLevel,
    status: candidate.status,
    prerequisiteIds: candidate.prerequisites.map((id) => id.toString()),
  }));
  const unmasteredPrerequisites = node.prerequisites
    .map((prerequisiteId) => planNodes.find(
      (candidate) => candidate._id.toString() === prerequisiteId.toString(),
    ))
    .filter(
      (prerequisite): prerequisite is NonNullable<typeof prerequisite> =>
        prerequisite !== undefined &&
        prerequisite.status !== "MASTERED" &&
        prerequisite.status !== "PASSED_IN_DIAGNOSTIC",
    )
    .map((prerequisite) => prerequisite.conceptName);
  const preGate = preGateIntrinsicLoad({
    bloomLevel: node.bloomLevel,
    directPrerequisiteCount: node.prerequisites.length,
    transitiveAncestorCount: countTransitiveAncestors(node._id.toString(), graphNodes),
    unmasteredPrerequisites,
    capacityThreshold: effectiveCapacity,
  });
  console.log(
    `[Learn Agent][System 1 Pre-Gate] Node="${node.conceptName}" bloom=${node.bloomLevel} IL=${preGate.intrinsicLoad.toFixed(2)} budget=${preGate.extrinsicBudget.toFixed(2)} mode=${preGate.mode}`,
  );
  await recordTelemetryEvent({
    userId: params.userId,
    planId: params.planId,
    nodeId: params.nodeId,
    conceptKey: normalizeConceptName(node.conceptName),
    agent: "learn-agent-system-1",
    eventType: "wml_pre_gate_assessed",
    metrics: { intrinsicLoad: preGate.intrinsicLoad, capacityThreshold: effectiveCapacity },
    metadata: {
      extrinsicBudget: preGate.extrinsicBudget,
      mode: preGate.mode,
      bloomLevel: node.bloomLevel,
    },
  });

  const remediation = previousAttempt !== undefined && tutorFeedback !== undefined;
  const initialDirectives = [...new Set([
    ...(remediation
      ? [
        "Use high scaffolding: isolate the learner's misconception, explain one small step, and provide a concrete example.",
        "Keep the explanation concise and do not introduce adjacent concepts.",
      ]
      : preGate.proactiveDirectives),
    ...(params.scaffoldingDirectives ?? []),
    ...(preGate.intrinsicLoad >= 0.65
      ? ["Decompose the concept into one atomic sub-step and anchor it in a concrete real-world analogy before introducing formal rules."]
      : []),
  ])];
  const memoryPreparation = await prepareTutorMemory({
    userId: params.userId,
    planId: params.planId,
    nodeId: params.nodeId,
    conceptName: node.conceptName,
    topic: plan.topic,
    query: `${plan.topic} ${node.conceptName} ${previousAttempt ?? ""} ${tutorFeedback ?? ""}`,
    limit: 4,
  }).catch((error: unknown) => {
    console.error(`[Learner Memory] Retrieval failed; continuing without memory: ${error instanceof Error ? error.message : String(error)}`);
    return { contextText: "", exposureId: undefined, memoryOn: false, retrievedCount: 0 };
  });
  if (memoryPreparation.exposureId) {
    await recordTelemetryEvent({
      userId: params.userId, planId: params.planId, nodeId: params.nodeId,
      conceptKey: normalizeConceptName(node.conceptName), agent: "learn-agent-system-1",
      eventType: "learner_memory_retrieved",
      metrics: { attemptIndex: Math.max(1, node.attemptCount ?? 0) },
      metadata: { exposureId: memoryPreparation.exposureId, memoryOn: memoryPreparation.memoryOn, retrievedCount: memoryPreparation.retrievedCount },
    });
  }
  const promptParams = {
    topic: plan.topic,
    conceptName: node.conceptName,
    bloomLevel: node.bloomLevel,
    scaffoldingDirectives: initialDirectives,
    preGateResult: preGate,
    ...(memoryPreparation.contextText ? { memoryContext: memoryPreparation.contextText } : {}),
    ...(remediation
      ? {
          previousAttempt,
          tutorFeedback,
          priorMistakeHistory: priorMistakes.map((attempt) => ({
            attemptNumber: attempt.attemptNumber,
            userAnswer: attempt.userAnswer,
            isOverloaded: attempt.wmlScore.isOverloaded,
            loadLevel: attempt.wmlScore.loadLevel,
            tutorFeedback: attempt.tutorFeedback,
          })),
        }
      : {}),
  };
  console.log(
    `[Learn Agent][Micro-Tutor] Generating ${remediation ? "remediation" : "initial"} lesson for "${node.conceptName}" (Bloom ${node.bloomLevel}).`,
  );

  let lesson = await generateLesson(promptParams, params.apiKey);
  let wmlAssessment: WmlAssessment = await assessNodeTurnWml({
    planId: params.planId,
    userId: params.userId,
    nodeId: params.nodeId,
    textToMeasure: `${lesson.explanation}\n\n${lesson.checkQuestion}`,
    capacityThreshold: effectiveCapacity,
  });
  const initialAssessment = wmlAssessment;
  let wasRegeneratedForOverload = false;
  const recordAssessment = async (
    assessment: WmlAssessment,
    attemptIndex: number,
  ) => recordTelemetryEvent({
    userId: params.userId,
    planId: params.planId,
    nodeId: params.nodeId,
    conceptKey: normalizeConceptName(node.conceptName),
    agent: "learn-agent-system-1",
    eventType: "lesson_wml_assessed",
    metrics: {
      intrinsicLoad: assessment.intrinsic.score,
      extrinsicLoad: assessment.extrinsic.score,
      totalWmlScore: assessment.totalWml,
      capacityThreshold: assessment.capacityThreshold,
      isOverloaded: assessment.isOverloaded,
      attemptIndex,
    },
  });
  await recordAssessment(initialAssessment, 0);

  const exceedsExtrinsicBudget =
    0.45 * wmlAssessment.extrinsic.score > preGate.extrinsicBudget;
  if (wmlAssessment.isOverloaded && exceedsExtrinsicBudget) {
    console.log(
      `[Learn Agent][Micro-Tutor] WML gatekeeper intervened for "${node.conceptName}"; regenerating once with ${wmlAssessment.scaffoldingDirectives.length} directive(s).`,
    );
    lesson = await generateLesson(
      {
        ...promptParams,
        scaffoldingDirectives: [...initialDirectives, ...wmlAssessment.scaffoldingDirectives],
      },
      params.apiKey,
    );
    wmlAssessment = await assessNodeTurnWml({
      planId: params.planId,
      userId: params.userId,
      nodeId: params.nodeId,
      textToMeasure: `${lesson.explanation}\n\n${lesson.checkQuestion}`,
      capacityThreshold: effectiveCapacity,
    });
    wasRegeneratedForOverload = true;
    await recordAssessment(wmlAssessment, 1);
  }

  await recordTelemetryEvent({
    userId: params.userId,
    planId: params.planId,
    nodeId: params.nodeId,
    conceptKey: normalizeConceptName(node.conceptName),
    agent: "learn-agent-system-1",
    eventType: wasRegeneratedForOverload ? "lesson_regenerated" : "lesson_generated",
    metrics: {
      intrinsicLoad: wmlAssessment.intrinsic.score,
      extrinsicLoad: wmlAssessment.extrinsic.score,
      totalWmlScore: wmlAssessment.totalWml,
      capacityThreshold: wmlAssessment.capacityThreshold,
      isOverloaded: wmlAssessment.isOverloaded,
      regenerationCount: wasRegeneratedForOverload ? 1 : 0,
      attemptIndex: wasRegeneratedForOverload ? 1 : 0,
      ...(wasRegeneratedForOverload ? { regenerationReason: "wml_overload" } : {}),
      durationMs: Date.now() - startedAt,
    },
    metadata: {
      initialIntrinsicLoad: initialAssessment.intrinsic.score,
      initialExtrinsicLoad: initialAssessment.extrinsic.score,
      initialTotalWmlScore: initialAssessment.totalWml,
    },
  });

  return {
    nodeId: node._id.toString(),
    conceptName: node.conceptName,
    bloomLevel: node.bloomLevel,
    lesson,
    wmlAssessment,
    preGate,
    regenerated: wasRegeneratedForOverload,
    wasRegeneratedForOverload,
    ...(memoryPreparation.exposureId ? { memoryExposureId: memoryPreparation.exposureId } : {}),
  };
}

export async function submitNodeAttempt(params: {
  planId: string;
  userId: string;
  nodeId: string;
  lesson: MicroLessonPayload;
  wmlAssessment: WmlAssessment;
  userAnswer: string;
  attemptCount: number;
  averageWml: number;
  capacityThreshold?: number;
  wmlSamples?: number[];
  memoryExposureId?: string;
  sessionId?: string;
  apiKey: string;
}): Promise<LearnerTurnEvaluation> {
  const startedAt = Date.now();
  const { plan, node, learner } = await verifyPlanAndNode(params);
  const conceptKey = normalizeConceptName(node.conceptName);
  let knownMisconceptions: string[] = [];
  try {
    const existingBelief = await LearnerBelief.findOne({ userId: params.userId, conceptKey }).select("misconceptions").lean();
    knownMisconceptions = (existingBelief?.misconceptions ?? [])
      .filter((item: any) => item.status !== "RESOLVED")
      .map((item: any) => String(item.label).slice(0, 160));
  } catch (error) {
    console.error(`[Learner Memory] Hypothesis lookup failed; evaluating without it: ${error instanceof Error ? error.message : String(error)}`);
  }
  const evaluationInput: LearnerEvaluationPromptInput = {
    topic: plan.topic,
    conceptName: node.conceptName,
    bloomLevel: node.bloomLevel,
    checkQuestion: params.lesson.checkQuestion,
    expectedCriteria: params.lesson.expectedCriteria,
    userAnswer: params.userAnswer,
    knownMisconceptions,
  };
  const result = await requestGeminiJson(
    getLearnerEvaluationPrompt(evaluationInput),
    params.apiKey,
    "learner evaluation",
  );
  if (typeof result.mastered !== "boolean" || typeof result.feedback !== "string") {
    throw new Error("Gemini learner evaluation must include mastered and feedback fields.");
  }
  if (result.hint !== null && typeof result.hint !== "string") {
    throw new Error("Gemini learner evaluation hint must be a string or null.");
  }
  if (result.contradictedMisconceptionLabels !== undefined && !Array.isArray(result.contradictedMisconceptionLabels)) {
    throw new Error("Gemini learner evaluation contradictedMisconceptionLabels must be an array.");
  }
  const contradictedMisconceptionLabels = (Array.isArray(result.contradictedMisconceptionLabels)
    ? result.contradictedMisconceptionLabels
    : []).filter((label: unknown): label is string =>
      typeof label === "string" && knownMisconceptions.includes(label.trim()),
    );

  const hint = typeof result.hint === "string" ? result.hint.trim() : "";
  const tutorFeedback = [result.feedback.trim(), hint].filter(Boolean).join(" ");
  const activeCapacityThreshold =
    params.capacityThreshold ?? learner?.capacityThreshold ?? DEFAULT_WML_CAPACITY;
  let attemptNumber = 0;
  let storedAttemptId: string | undefined;
  for (let retries = 0; retries < 5; retries += 1) {
    const latestAttempt = await AttemptLog.findOne({
      userId: params.userId,
      planId: params.planId,
      nodeId: params.nodeId,
    }).sort({ attemptNumber: -1 }).select("attemptNumber");
    attemptNumber = (latestAttempt?.attemptNumber ?? 0) + 1;
    try {
      const storedAttempt = await AttemptLog.create({
        userId: params.userId,
        planId: params.planId,
        nodeId: params.nodeId,
        conceptKey,
        attemptNumber,
        questionPrompt: params.lesson.checkQuestion,
        taskContext: params.lesson.explanation,
        userAnswer: params.userAnswer,
        isCorrect: result.mastered,
        wmlScore: params.wmlAssessment,
        tutorFeedback,
      });
      storedAttemptId = storedAttempt._id.toString();
      break;
    } catch (error) {
      if (
        (error as { code?: number })?.code !== 11000 ||
        retries === 4
      ) {
        throw error;
      }
    }
  }

  if (storedAttemptId && params.memoryExposureId) {
    try {
      await attachAttemptToMemoryExposure(params.memoryExposureId, storedAttemptId);
    } catch (error) {
      console.error(`[Learner Memory] Exposure linkage failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  if (storedAttemptId) {
    try {
      const prerequisiteNodes = node.prerequisites.length
        ? await PlanNode.find({ _id: { $in: node.prerequisites } }).select("conceptName").lean()
        : [];
      await captureLearningAttempt({
        attemptId: storedAttemptId,
        userId: params.userId,
        planId: params.planId,
        nodeId: params.nodeId,
        conceptName: node.conceptName,
        question: params.lesson.checkQuestion,
        answer: params.userAnswer,
        feedback: tutorFeedback,
        correct: result.mastered,
        bloomLevel: node.bloomLevel,
        // Follow-up attempts have already received targeted feedback; this is an
        // explicit heuristic assistance proxy until the UI logs assistance events.
        assistance: attemptNumber > 1 ? Math.min(0.75, 0.25 * (attemptNumber - 1)) : 0,
        ...(params.sessionId ? { sessionId: params.sessionId } : {}),
        relatedConceptNames: prerequisiteNodes.map((prerequisite) => prerequisite.conceptName),
        ...(typeof result.diagnosedMisconception === "string" && result.diagnosedMisconception.trim()
          ? { misconceptionLabel: result.diagnosedMisconception.trim() }
          : {}),
        ...(result.mastered && contradictedMisconceptionLabels.length
          ? { contradictedMisconceptionLabels }
          : {}),
      });
    } catch (error) {
      console.error(`[Learner Memory] Episode capture failed; tutoring result remains valid: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  const calculation = calculateCognitiveEfficiency({
    mastered: result.mastered,
    attemptCount: attemptNumber,
    averageWml: params.averageWml,
    capacityThreshold: activeCapacityThreshold,
  });
  const nextWmlSamples = [...(node.wmlSamples ?? []), params.wmlAssessment.totalWml];

  await Promise.all([
    User.updateOne(
      { _id: params.userId },
      { $set: { capacityThreshold: calculation.updatedCapacityThreshold } },
    ),
    PlanNode.updateOne(
      { _id: node._id, planId: params.planId },
      {
        $set: {
          attemptCount: attemptNumber,
          wmlSamples: nextWmlSamples,
          lastAttempt: params.userAnswer,
          lastTutorFeedback: tutorFeedback,
          status: result.mastered ? "MASTERED" : "IN_PROGRESS",
        },
        $push: {
          attempts: {
            attemptNumber,
            learnerAnswer: params.userAnswer,
            wmlScore: params.averageWml,
            tutorFeedback,
            passed: result.mastered,
            createdAt: new Date(),
          },
        },
      },
    ),
  ]);

  if (result.mastered) {
    await UserMastery.updateOne(
      {
        userId: params.userId,
        conceptKey,
      },
      {
        $setOnInsert: {
          userId: params.userId,
          conceptName: node.conceptName,
          conceptKey,
          canonicalConceptName: normalizeConceptName(node.conceptName),
        },
        $max: { masteryScore: calculation.durableMasteryScore },
      },
      { upsert: true },
    );
  }

  const masteryScore = result.mastered ? calculation.durableMasteryScore : 0.25;
  const normalizedAttemptCount = attemptNumber;
  const performanceScore = !result.mastered
    ? 0.25
    : normalizedAttemptCount === 1
      ? 1
      : normalizedAttemptCount === 2
        ? 0.85
        : 0.75;
  const mentalEffortScore = Number.isFinite(params.averageWml)
    ? Math.min(1, Math.max(0, params.averageWml))
    : 0;
  console.log(
    `[Learn Agent][System 2] Concept="${node.conceptName}" | Mastered=${result.mastered} | Efficiency=${calculation.efficiencyScore.toFixed(2)} | Mastery=${masteryScore.toFixed(2)} | Capacity=${calculation.updatedCapacityThreshold.toFixed(2)}.`,
  );
  const telemetryMetrics = {
    intrinsicLoad: params.wmlAssessment.intrinsic.score,
    extrinsicLoad: params.wmlAssessment.extrinsic.score,
    totalWmlScore: params.wmlAssessment.totalWml,
    capacityThreshold: params.wmlAssessment.capacityThreshold,
    isOverloaded: params.wmlAssessment.isOverloaded,
    paasEfficiency: calculation.efficiencyScore,
    performanceScore,
    mentalEffortScore,
    previousThreshold: activeCapacityThreshold,
    updatedThreshold: calculation.updatedCapacityThreshold,
    attemptIndex: attemptNumber,
    durationMs: Date.now() - startedAt,
  };
  const eventContext = {
    userId: params.userId,
    planId: params.planId,
    nodeId: params.nodeId,
    conceptKey,
    agent: "learn-agent-system-2" as const,
  };
  await recordTelemetryEvent({
    ...eventContext,
    eventType: "attempt_evaluated",
    metrics: telemetryMetrics,
    metadata: { correct: result.mastered, masteryScore },
  });
  if (activeCapacityThreshold !== calculation.updatedCapacityThreshold) {
    await recordTelemetryEvent({
      ...eventContext,
      eventType: "threshold_adjusted",
      metrics: telemetryMetrics,
      metadata: { correct: result.mastered },
    });
  }
  return {
    mastered: result.mastered,
    feedback: result.feedback.trim(),
    ...(hint ? { hint } : {}),
    masteryScore,
    updatedCapacityThreshold: calculation.updatedCapacityThreshold,
  };
}
