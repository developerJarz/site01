import mongoose, { Schema, Model, Types } from "mongoose";
import { DOCUMENT_SIDES, type DocumentSide } from "../identity/rules";
import "./User";

/**
 * One identity document image in private (authenticated) Cloudinary storage. No URL is stored:
 * staff view it through an API that checks permission, logs the view, and streams the file using a
 * signed link that expires within minutes. The image is never reachable from a public URL.
 */
export interface IVerificationDocument {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  verificationId?: Types.ObjectId | null;
  side: DocumentSide;
  storage: { provider: "cloudinary"; publicId: string; format: string; resourceType: "image" };
  mimeType: string;
  bytes: number;
  sha256: string;
  status: "UPLOADED" | "SUBMITTED" | "DELETED";
  deletedAt?: Date | null;
  deletedReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const VerificationDocumentSchema = new Schema<IVerificationDocument>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    verificationId: { type: Schema.Types.ObjectId, ref: "BidderVerification", default: null, index: true },
    side: { type: String, enum: DOCUMENT_SIDES, required: true },
    storage: {
      type: new Schema(
        { provider: { type: String, default: "cloudinary" }, publicId: String, format: String, resourceType: { type: String, default: "image" } },
        { _id: false }
      ),
      select: false,
    },
    mimeType: { type: String, required: true },
    bytes: { type: Number, required: true },
    sha256: { type: String, required: true },
    status: { type: String, enum: ["UPLOADED", "SUBMITTED", "DELETED"], default: "UPLOADED", index: true },
    deletedAt: { type: Date, default: null },
    deletedReason: { type: String, default: "" },
  },
  { timestamps: true }
);

export const VerificationDocument: Model<IVerificationDocument> =
  (mongoose.models.VerificationDocument as Model<IVerificationDocument>) ||
  mongoose.model<IVerificationDocument>("VerificationDocument", VerificationDocumentSchema);
