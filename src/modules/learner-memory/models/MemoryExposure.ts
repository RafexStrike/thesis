import mongoose, { Document, Model, Schema, Types } from "mongoose";

export interface MemoryExposureDocument extends Document {
  userId: Types.ObjectId;
  planId: Types.ObjectId;
  nodeId: string;
  conceptKey: string;
  assignmentKey?: string;
  assignmentId?: Types.ObjectId;
  attemptLogId?: Types.ObjectId;
  query: string;
  arm: "MEMORY_ON" | "MEMORY_OFF";
  propensity: number;
  randomized: boolean;
  episodeIds: Types.ObjectId[];
  featureVector: Record<string, number>;
  createdAt: Date;
  updatedAt: Date;
}
export type MemoryExposureModel = Model<MemoryExposureDocument>;

const MemoryExposureSchema = new Schema<MemoryExposureDocument, MemoryExposureModel>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  planId: { type: Schema.Types.ObjectId, ref: "Plan", required: true },
  nodeId: { type: String, required: true },
  conceptKey: { type: String, required: true, lowercase: true, trim: true },
  assignmentKey: String,
  assignmentId: { type: Schema.Types.ObjectId, ref: "MemoryAssignment" },
  attemptLogId: { type: Schema.Types.ObjectId, ref: "AttemptLog" },
  query: { type: String, required: true },
  arm: { type: String, enum: ["MEMORY_ON", "MEMORY_OFF"], required: true },
  propensity: { type: Number, min: 0.05, max: 1, required: true },
  randomized: { type: Boolean, required: true, default: false },
  episodeIds: [{ type: Schema.Types.ObjectId, ref: "LearningEpisode" }],
  featureVector: { type: Schema.Types.Mixed, required: true },
}, { timestamps: true, versionKey: false });

MemoryExposureSchema.index({ userId: 1, conceptKey: 1, createdAt: -1 });
MemoryExposureSchema.index({ assignmentKey: 1 });

export const MemoryExposure: MemoryExposureModel =
  (mongoose.models.MemoryExposure as MemoryExposureModel | undefined) ??
  mongoose.model<MemoryExposureDocument, MemoryExposureModel>("MemoryExposure", MemoryExposureSchema);

export default MemoryExposure;
