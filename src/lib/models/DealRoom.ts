import mongoose, { Schema, Document, Model } from "mongoose";
import "./Listing";
import "./User";
import "./Bid";

export interface IDealTimeline {
  status: string;
  date: Date;
  note: string;
  updatedBy: string;
}

export interface IDealRoom extends Document {
  listingId: mongoose.Types.ObjectId;
  sellerId: mongoose.Types.ObjectId;
  buyerId: mongoose.Types.ObjectId;
  bidId?: mongoose.Types.ObjectId;
  agreedPrice: number;
  status:
    | "offer_accepted"
    | "inspection_scheduled"
    | "document_verification"
    | "payment_transfer"
    | "completed"
    | "cancelled";
  inspectionDate?: Date;
  inspectionLocation?: string;
  notes?: string;
  timeline: IDealTimeline[];
  createdAt: Date;
  updatedAt: Date;
}

const DealRoomSchema: Schema<IDealRoom> = new Schema(
  {
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    bidId: { type: Schema.Types.ObjectId, ref: "Bid" },
    agreedPrice: { type: Number, required: true },
    status: {
      type: String,
      enum: [
        "offer_accepted",
        "inspection_scheduled",
        "document_verification",
        "payment_transfer",
        "completed",
        "cancelled",
      ],
      default: "offer_accepted",
      index: true,
    },
    inspectionDate: { type: Date },
    inspectionLocation: { type: String, default: "" },
    notes: { type: String, default: "" },
    timeline: [
      {
        status: { type: String, required: true },
        date: { type: Date, default: Date.now },
        note: { type: String, default: "" },
        updatedBy: { type: String, default: "system" },
      },
    ],
  },
  { timestamps: true }
);

export const DealRoom: Model<IDealRoom> =
  mongoose.models.DealRoom || mongoose.model<IDealRoom>("DealRoom", DealRoomSchema);
