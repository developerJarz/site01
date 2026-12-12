import mongoose, { Schema, Document, Model } from "mongoose";
import "./Listing";
import "./User";

export interface IFraudReport extends Document {
  listingId: mongoose.Types.ObjectId;
  reporterId?: mongoose.Types.ObjectId;
  reporterName?: string;
  reporterContact?: string;
  reason:
    | "fake_vehicle"
    | "fake_seller"
    | "wrong_details"
    | "suspected_stolen"
    | "fake_bidding"
    | "misleading_photos"
    | "suspicious_payment"
    | "other";
  details: string;
  status: "pending" | "investigating" | "dismissed" | "action_taken";
  adminNotes?: string;
  resolvedBy?: mongoose.Types.ObjectId;
  resolvedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
}

const FraudReportSchema: Schema<IFraudReport> = new Schema(
  {
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    reporterId: { type: Schema.Types.ObjectId, ref: "User" },
    reporterName: { type: String, default: "" },
    reporterContact: { type: String, default: "" },
    reason: {
      type: String,
      enum: [
        "fake_vehicle",
        "fake_seller",
        "wrong_details",
        "suspected_stolen",
        "fake_bidding",
        "misleading_photos",
        "suspicious_payment",
        "other",
      ],
      required: true,
      index: true,
    },
    details: { type: String, required: true, maxlength: 2000 },
    status: {
      type: String,
      enum: ["pending", "investigating", "dismissed", "action_taken"],
      default: "pending",
      index: true,
    },
    adminNotes: { type: String, default: "" },
    resolvedBy: { type: Schema.Types.ObjectId, ref: "User" },
    resolvedAt: { type: Date },
  },
  { timestamps: true }
);

export const FraudReport: Model<IFraudReport> =
  mongoose.models.FraudReport || mongoose.model<IFraudReport>("FraudReport", FraudReportSchema);
