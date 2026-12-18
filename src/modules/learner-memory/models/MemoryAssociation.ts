import mongoose, { Document, Model, Schema, Types } from "mongoose";

export interface MemoryAssociationDocument extends Document {
  userId: Types.ObjectId;
  fromEpisodeId: Types.ObjectId;
  toEpisodeId: Types.ObjectId;
  relationType: "SAME_CONCEPT" | "RELATED_CONCEPT" | "LEXICAL_OVERLAP";
  strength: number;
  createdAt: Date;
  updatedAt: Date;
}
export type MemoryAssociationModel = Model<MemoryAssociationDocument>;

const MemoryAssociationSchema = new Schema<MemoryAssociationDocument, MemoryAssociationModel>({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  fromEpisodeId: { type: Schema.Types.ObjectId, ref: "LearningEpisode", required: true },
  toEpisodeId: { type: Schema.Types.ObjectId, ref: "LearningEpisode", required: true },
  relationType: { type: String, enum: ["SAME_CONCEPT", "RELATED_CONCEPT", "LEXICAL_OVERLAP"], required: true },
  strength: { type: Number, min: 0, max: 1, required: true },
}, { timestamps: true, versionKey: false });

MemoryAssociationSchema.index({ userId: 1, fromEpisodeId: 1, toEpisodeId: 1 }, { unique: true });
MemoryAssociationSchema.index({ userId: 1, fromEpisodeId: 1, strength: -1 });

export const MemoryAssociation: MemoryAssociationModel =
  (mongoose.models.MemoryAssociation as MemoryAssociationModel | undefined) ??
  mongoose.model<MemoryAssociationDocument, MemoryAssociationModel>("MemoryAssociation", MemoryAssociationSchema);

export default MemoryAssociation;
