import mongoose, { Schema, Model, Types } from "mongoose";
import { BID_STATUSES, type BidStatus } from "../auction/rules";
import "./Auction";
import "./Listing";
import "./User";

/**
 * A bid is permanent. Amount, bidder, auction and time are immutable; only `status` changes as the
 * auction moves on (outbid, won, accepted...). Counteroffers live in AuctionOffer and never touch
 * this record.
 */
export interface IBid {
  _id: Types.ObjectId;
  auctionId: Types.ObjectId;
  listingId: Types.ObjectId;
  bidderId: Types.ObjectId;
  /** Per-auction pseudonym, e.g. "Bidder 3". The same person gets a different label on each car. */
  bidderLabel: string;
  amount: number;
  /** Highest bid just before this one (0 for the first). */
  previousHighest: number;
  status: BidStatus;
  /** Client-generated key; a retried submission returns the original bid instead of a duplicate. */
  idempotencyKey: string;
  /** The bidder agreed to let the seller see their phone number for this bid. */
  contactConsent: boolean;
  contactPhone?: string;
  /** Whether this bid pushed the end time back (anti-sniping). */
  extendedAuction: boolean;
  ipHash?: string;
  createdAt: Date;
  updatedAt: Date;
}

const BidSchema = new Schema<IBid>(
  {
    auctionId: { type: Schema.Types.ObjectId, ref: "Auction", required: true, immutable: true },
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, immutable: true, index: true },
    bidderId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    bidderLabel: { type: String, required: true, immutable: true },
    amount: { type: Number, required: true, min: 1, immutable: true },
    previousHighest: { type: Number, default: 0, immutable: true },
    status: { type: String, enum: BID_STATUSES, default: "LEADING" },
    idempotencyKey: { type: String, required: true, immutable: true, maxlength: 80 },
    contactConsent: { type: Boolean, default: false, immutable: true },
    contactPhone: { type: String, select: false, immutable: true },
    extendedAuction: { type: Boolean, default: false, immutable: true },
    ipHash: { type: String, select: false, immutable: true },
  },
  { timestamps: true }
);

BidSchema.index({ auctionId: 1, amount: -1 });
BidSchema.index({ auctionId: 1, createdAt: -1 });
BidSchema.index({ bidderId: 1, createdAt: -1 });
BidSchema.index({ bidderId: 1, idempotencyKey: 1 }, { unique: true, name: "bid_idempotency" });
// Two bids of the same amount can never both be accepted on one auction.
BidSchema.index({ auctionId: 1, amount: 1 }, { unique: true, name: "one_bid_per_amount" });

// Bid history can't be deleted through the application.
for (const op of ["deleteOne", "deleteMany", "findOneAndDelete"] as const) {
  BidSchema.pre(op, function () {
    throw new Error("Bids are permanent and can't be deleted.");
  });
}

export const Bid: Model<IBid> = (mongoose.models.Bid as Model<IBid>) || mongoose.model<IBid>("Bid", BidSchema);
