import mongoose, { Schema, Model, Types } from "mongoose";
import "./Auction";

export const AUCTION_EVENT_TYPES = [
  "CREATED", "UPDATED", "STARTED", "BID_PLACED", "EXTENDED", "PAUSED", "RESUMED", "CLOSED",
  "ACCEPTED", "DECLINED", "OFFER_MADE", "COUNTER_OFFER", "OFFER_ACCEPTED", "OFFER_REJECTED",
  "SOLD", "UNSOLD", "CANCELLED",
] as const;
export type AuctionEventType = (typeof AUCTION_EVENT_TYPES)[number];

/**
 * Append-only timeline of an auction. `public: true` events (bids, extensions, start/close) may be
 * shown to everyone and carry only public data: amounts and per-auction bidder labels.
 */
export interface IAuctionEvent {
  _id: Types.ObjectId;
  auctionId: Types.ObjectId;
  type: AuctionEventType;
  public: boolean;
  actorId?: Types.ObjectId | null;
  actorRole?: "system" | "seller" | "buyer" | "staff";
  data: Record<string, unknown>;
  createdAt: Date;
}

const AuctionEventSchema = new Schema<IAuctionEvent>(
  {
    auctionId: { type: Schema.Types.ObjectId, ref: "Auction", required: true },
    type: { type: String, enum: AUCTION_EVENT_TYPES, required: true },
    public: { type: Boolean, default: false },
    actorId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    actorRole: { type: String, enum: ["system", "seller", "buyer", "staff"], default: "system" },
    data: { type: Schema.Types.Mixed, default: {} },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
AuctionEventSchema.index({ auctionId: 1, createdAt: -1 });

for (const op of ["updateOne", "updateMany", "findOneAndUpdate", "replaceOne", "deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  AuctionEventSchema.pre(op, function () {
    throw new Error("Auction events are append-only.");
  });
}

export const AuctionEvent: Model<IAuctionEvent> =
  (mongoose.models.AuctionEvent as Model<IAuctionEvent>) || mongoose.model<IAuctionEvent>("AuctionEvent", AuctionEventSchema);
