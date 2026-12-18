import "dotenv/config";
import { createHash } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { connectToDatabase, disconnectFromDatabase } from "../../../config/db.js";
import { MemoryExposure } from "../models/MemoryExposure.js";
import { MemoryOutcome } from "../models/MemoryOutcome.js";

const [outputPath] = process.argv.slice(2);

function pseudonym(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}

try {
  await connectToDatabase();
  const outcomes = await MemoryOutcome.find({}).sort({ createdAt: 1 }).lean();
  const exposureIds = outcomes.map((item) => item.exposureId);
  const exposures = exposureIds.length
    ? await MemoryExposure.find({ _id: { $in: exposureIds } }).lean()
    : [];
  const exposureById = new Map(exposures.map((item) => [item._id.toString(), item]));
  const records = outcomes.flatMap((outcome) => {
    const exposure = exposureById.get(outcome.exposureId.toString());
    if (!exposure || !exposure.randomized) return [];
    const clusterKey = exposure.assignmentKey ?? `${exposure.userId}:${exposure.planId}:${exposure.nodeId}`;
    return [{
      outcomeId: outcome._id.toString(),
      clusterId: pseudonym(clusterKey),
      participantId: pseudonym(exposure.userId.toString()),
      conceptKey: outcome.conceptKey,
      arm: exposure.arm,
      propensity: exposure.propensity,
      baselineScore: outcome.baselineScore,
      followupScore: outcome.followupScore,
      ...(outcome.transferScore !== undefined ? { transferScore: outcome.transferScore } : {}),
      normalizedReward: outcome.normalizedReward,
      policyUpdated: outcome.policyUpdated,
      recordedAt: outcome.createdAt.toISOString(),
    }];
  });
  const payload = `${JSON.stringify(records, null, 2)}\n`;
  if (outputPath) {
    await writeFile(outputPath, payload, { encoding: "utf8", flag: "wx" });
    console.log(`Exported ${records.length} randomized outcomes to ${outputPath}`);
  } else {
    process.stdout.write(payload);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await disconnectFromDatabase();
}
