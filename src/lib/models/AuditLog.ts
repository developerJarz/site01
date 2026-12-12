import mongoose, { Schema, Model, Types } from "mongoose";
import "./User";

/**
 * Immutable trail of security-relevant actions: verification decisions, every view of an identity
 * document, document deletion, auction moderation and settlement. Updates and deletes are blocked
 * in the application; there is no expiry.
 */
export interface IAuditLog {
  _id: Types.ObjectId;
  actorId?: Types.ObjectId | null;
  actorRole: string;
  action: string;
  targetType: "verification" | "verification_document" | "auction" | "bid" | "offer" | "user";
  targetId: string;
  /** The person the record is about, so their whole history can be listed. */
  subjectUserId?: Types.ObjectId | null;
  details: Record<string, unknown>;
  ipHash: string;
  createdAt: Date;
}

const AuditLogSchema = new Schema<IAuditLog>(
  {
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorRole: { type: String, default: "" },
    action: { type: String, required: true },
    targetType: { type: String, required: true },
    targetId: { type: String, required: true },
    subjectUserId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    details: { type: Schema.Types.Mixed, default: {} },
    ipHash: { type: String, default: "" },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
AuditLogSchema.index({ targetType: 1, targetId: 1, createdAt: -1 });
AuditLogSchema.index({ subjectUserId: 1, createdAt: -1 });
AuditLogSchema.index({ actorId: 1, createdAt: -1 });

for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  AuditLogSchema.pre(op, function () {
    throw new Error("The audit log is append-only.");
  });
}

export const AuditLog: Model<IAuditLog> =
  (mongoose.models.AuditLog as Model<IAuditLog>) || mongoose.model<IAuditLog>("AuditLog", AuditLogSchema);
