import "dotenv/config";
import { connectToDatabase, disconnectFromDatabase } from "../../../config/db.js";
import { recordDelayedLearningOutcome } from "../services/memory-service.js";

const [exposureId, baselineRaw, followupRaw, transferRaw] = process.argv.slice(2);
if (!exposureId || baselineRaw === undefined || followupRaw === undefined) {
  console.error("Usage: npx tsx src/modules/learner-memory/cli/record-outcome.ts <exposureId> <baselineScore0to1> <followupScore0to1> [transferScore0to1]");
  process.exit(2);
}
const baselineScore = Number(baselineRaw);
const followupScore = Number(followupRaw);
const transferScore = transferRaw === undefined ? undefined : Number(transferRaw);
if (![baselineScore, followupScore, ...(transferScore === undefined ? [] : [transferScore])].every((n) => Number.isFinite(n) && n >= 0 && n <= 1)) {
  console.error("Scores must be numeric values in the range 0..1.");
  process.exit(2);
}

try {
  await connectToDatabase();
  const outcome = await recordDelayedLearningOutcome({ exposureId, baselineScore, followupScore, ...(transferScore !== undefined ? { transferScore } : {}) });
  console.log(JSON.stringify({
    outcomeId: outcome._id.toString(),
    exposureId: outcome.exposureId.toString(),
    normalizedReward: outcome.normalizedReward,
    policyUpdated: outcome.policyUpdated,
  }, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await disconnectFromDatabase();
}
