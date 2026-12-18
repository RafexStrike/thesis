import mongoose, { Document, Model, Schema, Types } from "mongoose";

export const EPISODE_STATUSES = ["PROVISIONAL", "ACTIVE", "CONSOLIDATED", "ARCHIVED"] as const;
export type EpisodeStatus = (typeof EPISODE_STATUSES)[number];

export interface MemoryFeatureVector {
  surprise: number;
  novelty: number;
  diagnosticValue: number;
  difficulty: number;
  independentEvidence: number;
  recurrence: number;
}

export interface LearningEpisodeDocument extends Document {
  eventId: string;
  userId: Types.ObjectId;
  planId: Types.ObjectId;
  nodeId: string;
  sessionId?: string;
  conceptKey: string;
  conceptName: string;
  question: string;
  answer: string;
  reasoning: string;
  feedback: string;
  text: string;
  correct: boolean;
  difficulty: number;
  assistance: number;
  masteryEvidenceWeight: number;
  masteryBefore: { alpha: number; beta: number; mean: number };
  masteryAfter: { alpha: number; beta: number; mean: number };
  misconceptionLabel?: string;
  relatedConceptKeys: string[];
  features: MemoryFeatureVector;
  salience: number;
  predictedUtility: number;
  retentionScore: number;
  status: EpisodeStatus;
  source: string;
  createdAt: Date;
  updatedAt: Date;
}

export type LearningEpisodeModel = Model<LearningEpisodeDocument>;

const FeatureSchema = new Schema<MemoryFeatureVector>({
  surprise: { type: Number, min: 0, max: 1, required: true },
  novelty: { type: Number, min: 0, max: 1, required: true },
  diagnosticValue: { type: Number, min: 0, max: 1, required: true },
  difficulty: { type: Number, min: 0, max: 1, required: true },
  independentEvidence: { type: Number, min: 0, max: 1, required: true },
  recurrence: { type: Number, min: 0, max: 1, required: true },
}, { _id: false });

const LearningEpisodeSchema = new Schema<LearningEpisodeDocument, LearningEpisodeModel>({
  eventId: { type: String, required: true, immutable: true },
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
  planId: { type: Schema.Types.ObjectId, ref: "Plan", required: true, immutable: true },
  nodeId: { type: String, required: true, immutable: true },
  sessionId: { type: String, trim: true, immutable: true },
  conceptKey: { type: String, required: true, lowercase: true, trim: true, immutable: true },
  conceptName: { type: String, required: true, trim: true, immutable: true },
  question: { type: String, default: "", immutable: true },
  answer: { type: String, required: true, immutable: true },
  reasoning: { type: String, default: "", immutable: true },
  feedback: { type: String, default: "", immutable: true },
  text: { type: String, required: true, immutable: true },
  correct: { type: Boolean, required: true, immutable: true },
  difficulty: { type: Number, min: 0, max: 1, required: true, immutable: true },
  assistance: { type: Number, min: 0, max: 1, required: true, immutable: true },
  masteryEvidenceWeight: { type: Number, min: 0, max: 1, required: true, immutable: true },
  masteryBefore: {
    alpha: { type: Number, required: true, immutable: true },
    beta: { type: Number, required: true, immutable: true },
    mean: { type: Number, min: 0, max: 1, required: true, immutable: true },
  },
  masteryAfter: {
    alpha: { type: Number, required: true, immutable: true },
    beta: { type: Number, required: true, immutable: true },
    mean: { type: Number, min: 0, max: 1, required: true, immutable: true },
  },
  misconceptionLabel: { type: String, trim: true, immutable: true },
  relatedConceptKeys: { type: [String], default: [], immutable: true },
  features: { type: FeatureSchema, required: true, immutable: true },
  salience: { type: Number, min: 0, max: 1, required: true, immutable: true },
  predictedUtility: { type: Number, min: 0, max: 1, required: true, immutable: true },
  retentionScore: { type: Number, min: 0, max: 1, required: true, immutable: true },
  status: { type: String, enum: EPISODE_STATUSES, required: true },
  source: { type: String, default: "micro-tutor-attempt", immutable: true },
}, { timestamps: true, versionKey: false });

LearningEpisodeSchema.index({ userId: 1, eventId: 1 }, { unique: true });
LearningEpisodeSchema.index({ userId: 1, conceptKey: 1, createdAt: -1 });
LearningEpisodeSchema.index({ userId: 1, status: 1, retentionScore: -1 });

export const LearningEpisode: LearningEpisodeModel =
  (mongoose.models.LearningEpisode as LearningEpisodeModel | undefined) ??
  mongoose.model<LearningEpisodeDocument, LearningEpisodeModel>("LearningEpisode", LearningEpisodeSchema);

export default LearningEpisode;
