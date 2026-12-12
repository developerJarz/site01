import mongoose, { Schema, Model, Types } from "mongoose";
import "./Auction";
import "./Bid";
import "./Listing";
import "./User";

export const OFFER_STATUSES = ["PENDING", "ACCEPTED", "REJECTED", "EXPIRED", "WITHDRAWN", "SUPERSEDED"] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

/**
 * A direct offer from a buyer, or a counteroffer from either side. Each counter points at the offer
 * (or bid) it answers, so a negotiation is a chain; bids themselves are never edited.
 */
export interface IAuctionOffer {
  _id: Types.ObjectId;
  auctionId: Types.ObjectId;
  listingId: Types.ObjectId;
  sellerId: Types.ObjectId;
  buyerId: Types.ObjectId;
  kind: "DIRECT_OFFER" | "COUNTER_OFFER";
  /** Who made this offer, and so who has to answer it. */
  fromRole: "BUYER" | "SELLER";
  amount: number;
  message: string;
  status: OfferStatus;
  inReplyToBidId?: Types.ObjectId | null;
  inReplyToOfferId?: Types.ObjectId | null;
  expiresAt: Date;
  respondedAt?: Date | null;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

const AuctionOfferSchema = new Schema<IAuctionOffer>(
  {
    auctionId: { type: Schema.Types.ObjectId, ref: "Auction", required: true, immutable: true },
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, immutable: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    buyerId: { type: Schema.Types.ObjectId, ref: "User", required: true, immutable: true },
    kind: { type: String, enum: ["DIRECT_OFFER", "COUNTER_OFFER"], required: true, immutable: true },
    fromRole: { type: String, enum: ["BUYER", "SELLER"], required: true, immutable: true },
    amount: { type: Number, required: true, min: 1, immutable: true },
    message: { type: String, default: "", maxlength: 500, immutable: true },
    status: { type: String, enum: OFFER_STATUSES, default: "PENDING" },
    inReplyToBidId: { type: Schema.Types.ObjectId, ref: "Bid", default: null, immutable: true },
    inReplyToOfferId: { type: Schema.Types.ObjectId, ref: "AuctionOffer", default: null, immutable: true },
    expiresAt: { type: Date, required: true },
    respondedAt: { type: Date, default: null },
    idempotencyKey: { type: String, required: true, maxlength: 80, immutable: true },
  },
  { timestamps: true }
);
AuctionOfferSchema.index({ auctionId: 1, createdAt: -1 });
AuctionOfferSchema.index({ buyerId: 1, createdAt: -1 });
AuctionOfferSchema.index({ sellerId: 1, status: 1 });
AuctionOfferSchema.index({ status: 1, expiresAt: 1 });
AuctionOfferSchema.index({ auctionId: 1, buyerId: 1, idempotencyKey: 1 }, { unique: true, name: "offer_idempotency" });

export const AuctionOffer: Model<IAuctionOffer> =
  (mongoose.models.AuctionOffer as Model<IAuctionOffer>) || mongoose.model<IAuctionOffer>("AuctionOffer", AuctionOfferSchema);
