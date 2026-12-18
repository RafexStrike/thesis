import mongoose, { Document, Model, Schema } from "mongoose";

export interface MemoryPolicyStateDocument extends Document {
  scope: string;
  weights: Record<string, number>;
  bias: number;
  learningRate: number;
  updates: number;
  processedOutcomeIds: string[];
  createdAt: Date;
  updatedAt: Date;
}
export type MemoryPolicyStateModel = Model<MemoryPolicyStateDocument>;

const MemoryPolicyStateSchema = new Schema<MemoryPolicyStateDocument, MemoryPolicyStateModel>({
  scope: { type: String, required: true, unique: true },
  weights: { type: Schema.Types.Mixed, required: true },
  bias: { type: Number, required: true, default: 0 },
  learningRate: { type: Number, required: true, default: 0.025 },
  updates: { type: Number, min: 0, required: true, default: 0 },
  processedOutcomeIds: { type: [String], default: [] },
}, { timestamps: true, versionKey: false });

export const MemoryPolicyState: MemoryPolicyStateModel =
  (mongoose.models.MemoryPolicyState as MemoryPolicyStateModel | undefined) ??
  mongoose.model<MemoryPolicyStateDocument, MemoryPolicyStateModel>("MemoryPolicyState", MemoryPolicyStateSchema);

export default MemoryPolicyState;
