import "dotenv/config";
import { connectToDatabase, disconnectFromDatabase } from "../../../config/db.js";
import { consolidateLearnerMemory } from "../services/memory-service.js";

const [userId, conceptKey] = process.argv.slice(2);
if (!userId) {
  console.error("Usage: npx tsx src/modules/learner-memory/cli/consolidate.ts <userObjectId> [conceptKey]");
  process.exit(2);
}
try {
  await connectToDatabase();
  const result = await consolidateLearnerMemory(userId, conceptKey);
  console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
} finally {
  await disconnectFromDatabase();
}
