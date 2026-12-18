import mongoose, { Document, Model, Schema, Types } from "mongoose";

export interface MemoryOutcomeDocument extends Document {
  exposureId: Types.ObjectId;
  userId: Types.ObjectId;
  conceptKey: string;
  baselineScore: number;
  followupScore: number;
  transferScore?: number;
  normalizedReward: number;
  policyUpdated: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export type MemoryOutcomeModel = Model<MemoryOutcomeDocument>;

const MemoryOutcomeSchema = new Schema<MemoryOutcomeDocument, MemoryOutcomeModel>({
  exposureId: { type: Schema.Types.ObjectId, ref: "MemoryExposure", required: true, unique: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  conceptKey: { type: String, required: true, lowercase: true, trim: true },
  baselineScore: { type: Number, min: 0, max: 1, required: true },
  followupScore: { type: Number, min: 0, max: 1, required: true },
  transferScore: { type: Number, min: 0, max: 1 },
  normalizedReward: { type: Number, min: 0, max: 1, required: true },
  policyUpdated: { type: Boolean, required: true, default: false },
}, { timestamps: true, versionKey: false });

MemoryOutcomeSchema.index({ userId: 1, conceptKey: 1, createdAt: -1 });

export const MemoryOutcome: MemoryOutcomeModel =
  (mongoose.models.MemoryOutcome as MemoryOutcomeModel | undefined) ??
  mongoose.model<MemoryOutcomeDocument, MemoryOutcomeModel>("MemoryOutcome", MemoryOutcomeSchema);

export default MemoryOutcome;
