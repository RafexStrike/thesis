import mongoose, { Document, Model, Schema, Types } from "mongoose";

export interface MisconceptionHypothesis {
  label: string;
  support: number;
  contradiction: number;
  confidence: number;
  status: "PROVISIONAL" | "ACTIVE" | "RESOLVED";
  evidenceIds: Types.ObjectId[];
  supportingSessionIds: string[];
  contradictingSessionIds: string[];
}

export interface LearnerBeliefDocument extends Document {
  userId: Types.ObjectId;
  conceptKey: string;
  conceptName: string;
  masteryAlpha: number;
  masteryBeta: number;
  effectiveEvidence: number;
  masteryMean: number;
  masteryVariance: number;
  uncertainty: number;
  evidenceIds: Types.ObjectId[];
  misconceptions: MisconceptionHypothesis[];
  consolidatedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

export type LearnerBeliefModel = Model<LearnerBeliefDocument>;

const MisconceptionSchema = new Schema<MisconceptionHypothesis>({
  label: { type: String, required: true, trim: true },
  support: { type: Number, min: 0, default: 0 },
  contradiction: { type: Number, min: 0, default: 0 },
  confidence: { type: Number, min: 0, max: 1, default: 0.5 },
  status: { type: String, enum: ["PROVISIONAL", "ACTIVE", "RESOLVED"], default: "PROVISIONAL" },
  evidenceIds: [{ type: Schema.Types.ObjectId, ref: "LearningEpisode" }],
  supportingSessionIds: [String],
  contradictingSessionIds: [String],
}, { _id: false });

const LearnerBeliefSchema = new Schema<LearnerBeliefDocument, LearnerBeliefModel>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  conceptKey: { type: String, required: true, lowercase: true, trim: true, immutable: true },
  conceptName: { type: String, required: true, trim: true },
  masteryAlpha: { type: Number, min: 1, default: 1 },
  masteryBeta: { type: Number, min: 1, default: 1 },
  effectiveEvidence: { type: Number, min: 0, default: 0 },
  masteryMean: { type: Number, min: 0, max: 1, default: 0.5 },
  masteryVariance: { type: Number, min: 0, default: 1 / 12 },
  uncertainty: { type: Number, min: 0, max: 1, default: 1 },
  evidenceIds: [{ type: Schema.Types.ObjectId, ref: "LearningEpisode" }],
  misconceptions: { type: [MisconceptionSchema], default: [] },
  consolidatedAt: Date,
}, { timestamps: true, versionKey: false });

LearnerBeliefSchema.index({ userId: 1, conceptKey: 1 }, { unique: true });

export const LearnerBelief: LearnerBeliefModel =
  (mongoose.models.LearnerBelief as LearnerBeliefModel | undefined) ??
  mongoose.model<LearnerBeliefDocument, LearnerBeliefModel>("LearnerBelief", LearnerBeliefSchema);

export default LearnerBelief;
