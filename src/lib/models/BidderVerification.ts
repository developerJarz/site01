import mongoose, { Schema, Model, Types } from "mongoose";
import { DOCUMENT_TYPES, VERIFICATION_STATUSES, type DocumentType, type VerificationStatus } from "../identity/rules";
import "./User";

/**
 * A buyer's identity verification: one record per user, holding the current application. Kept
 * separate from vehicle paper verification on listings. The document number and date of birth are
 * encrypted (see lib/identity/crypto); only the last four digits are stored in the clear.
 * Every decision is also written to AuditLog, which is the permanent history.
 */
export interface IBidderVerification {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  status: VerificationStatus;
  documentType?: DocumentType;
  fullName?: string;
  documentNumberSealed?: string;
  documentNumberHash?: string;
  documentNumberLast4?: string;
  dateOfBirthSealed?: string;
  licenceExpiry?: Date | null;
  phone?: string;
  /** Phone confirmed by staff (call or SMS) during review. */
  phoneVerified: boolean;
  phoneVerifiedMethod?: "STAFF_CALL" | "SMS_OTP" | null;
  /** The buyer lets sellers they bid with see their phone number. Per-bid consent still applies. */
  shareContactWithSellers: boolean;
  consent?: { version: string; acceptedAt: Date; ipHash: string } | null;
  documentIds: Types.ObjectId[];
  submissionCount: number;
  submittedAt?: Date | null;
  reviewerId?: Types.ObjectId | null;
  reviewStartedAt?: Date | null;
  decidedAt?: Date | null;
  /** Shown to the buyer. */
  decisionReason?: string;
  /** Staff only; never returned to the buyer. */
  internalNotes: { authorId: Types.ObjectId; note: string; createdAt: Date }[];
  approvedAt?: Date | null;
  expiresAt?: Date | null;
  /** After this date the stored document images are deleted by the retention sweep. */
  retainDocumentsUntil?: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

const BidderVerificationSchema = new Schema<IBidderVerification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, unique: true },
    status: { type: String, enum: VERIFICATION_STATUSES, default: "NOT_SUBMITTED", index: true },
    documentType: { type: String, enum: DOCUMENT_TYPES },
    fullName: { type: String, trim: true, maxlength: 100 },
    documentNumberSealed: { type: String, select: false },
    documentNumberHash: { type: String, select: false, index: true },
    documentNumberLast4: { type: String, default: "" },
    dateOfBirthSealed: { type: String, select: false },
    licenceExpiry: { type: Date, default: null },
    phone: { type: String, default: "" },
    phoneVerified: { type: Boolean, default: false },
    phoneVerifiedMethod: { type: String, enum: ["STAFF_CALL", "SMS_OTP", null], default: null },
    shareContactWithSellers: { type: Boolean, default: false },
    consent: {
      type: new Schema({ version: String, acceptedAt: Date, ipHash: String }, { _id: false }),
      default: null,
    },
    documentIds: [{ type: Schema.Types.ObjectId, ref: "VerificationDocument" }],
    submissionCount: { type: Number, default: 0 },
    submittedAt: { type: Date, default: null },
    reviewerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    reviewStartedAt: { type: Date, default: null },
    decidedAt: { type: Date, default: null },
    decisionReason: { type: String, default: "", maxlength: 500 },
    internalNotes: {
      type: [{ authorId: { type: Schema.Types.ObjectId, ref: "User" }, note: { type: String, maxlength: 1000 }, createdAt: Date, _id: false }],
      default: [],
      select: false,
    },
    approvedAt: { type: Date, default: null },
    expiresAt: { type: Date, default: null, index: true },
    retainDocumentsUntil: { type: Date, default: null, index: true },
  },
  { timestamps: true }
);
BidderVerificationSchema.index({ status: 1, submittedAt: 1 });

export const BidderVerification: Model<IBidderVerification> =
  (mongoose.models.BidderVerification as Model<IBidderVerification>) ||
  mongoose.model<IBidderVerification>("BidderVerification", BidderVerificationSchema);
