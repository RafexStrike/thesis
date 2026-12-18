import mongoose, { Document, Model, Schema, Types } from "mongoose";

export interface MemoryAssignmentDocument extends Document {
  assignmentKey: string;
  userId: Types.ObjectId;
  planId: Types.ObjectId; // first plan in which the participant was assigned
  nodeId: string; // first node in which the participant was assigned
  arm: "MEMORY_ON" | "MEMORY_OFF";
  propensity: number;
  randomized: boolean;
  createdAt: Date;
  updatedAt: Date;
}
export type MemoryAssignmentModel = Model<MemoryAssignmentDocument>;

const MemoryAssignmentSchema = new Schema<MemoryAssignmentDocument, MemoryAssignmentModel>({
  assignmentKey: { type: String, required: true, unique: true, immutable: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  planId: { type: Schema.Types.ObjectId, ref: "Plan", required: true, immutable: true },
  nodeId: { type: String, required: true, immutable: true },
  arm: { type: String, enum: ["MEMORY_ON", "MEMORY_OFF"], required: true, immutable: true },
  propensity: { type: Number, min: 0.05, max: 1, required: true, immutable: true },
  randomized: { type: Boolean, required: true, immutable: true },
}, { timestamps: true, versionKey: false });

MemoryAssignmentSchema.index({ userId: 1, planId: 1, nodeId: 1 }, { unique: true });

export const MemoryAssignment: MemoryAssignmentModel =
  (mongoose.models.MemoryAssignment as MemoryAssignmentModel | undefined) ??
  mongoose.model<MemoryAssignmentDocument, MemoryAssignmentModel>("MemoryAssignment", MemoryAssignmentSchema);

export default MemoryAssignment;
