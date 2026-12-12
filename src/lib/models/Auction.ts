import mongoose, { Schema, Model, Types } from "mongoose";
import { AUCTION_STATUSES, OPEN_STATUSES, type AuctionStatus } from "../auction/rules";
import "./Listing";
import "./User";

export interface IAuction {
  _id: Types.ObjectId;
  listingId: Types.ObjectId;
  sellerId: Types.ObjectId;
  status: AuctionStatus;
  /** True while the auction occupies its listing; a unique partial index allows one per listing. */
  open: boolean;
  startingPrice: number;
  minIncrement: number;
  /** Confidential. Never selected by default and never sent to buyers. */
  reservePrice?: number | null;
  askingPriceAtStart: number;
  startsAt: Date;
  endsAt: Date;
  originalEndsAt: Date;
  autoExtend: { enabled: boolean; windowSeconds: number; extendSeconds: number; maxExtensions: number };
  extensionCount: number;
  directOffersEnabled: boolean;
  requireVerification: boolean;
  terms: string;
  currentHighestBid: number;
  highestBidId?: Types.ObjectId | null;
  highestBidderId?: Types.ObjectId | null;
  bidCount: number;
  /** Number of distinct bidders; also the source of per-auction labels ("Bidder 3"). */
  bidderSeq: number;
  /** Bumped on every state change so concurrent writers can detect a stale read. */
  version: number;
  pausedAt?: Date | null;
  result?: {
    outcome: "NO_BIDS" | "RESERVE_NOT_MET" | "RESERVE_MET";
    closedAt: Date;
    winningBidId?: Types.ObjectId | null;
    winnerId?: Types.ObjectId | null;
    amount?: number | null;
    decisionDueAt?: Date | null;
  } | null;
  sale?: {
    acceptedAt?: Date;
    acceptedBidId?: Types.ObjectId | null;
    acceptedOfferId?: Types.ObjectId | null;
    buyerId?: Types.ObjectId | null;
    amount?: number;
    dealRoomId?: Types.ObjectId | null;
    completedAt?: Date;
  } | null;
  cancelReason?: string;
  createdAt: Date;
  updatedAt: Date;
}

const AuctionSchema = new Schema<IAuction>(
  {
    listingId: { type: Schema.Types.ObjectId, ref: "Listing", required: true, index: true },
    sellerId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    status: { type: String, enum: AUCTION_STATUSES, default: "SCHEDULED", index: true },
    open: { type: Boolean, default: true },
    startingPrice: { type: Number, required: true, min: 0 },
    minIncrement: { type: Number, required: true, min: 1 },
    reservePrice: { type: Number, default: null, select: false },
    askingPriceAtStart: { type: Number, default: 0 },
    startsAt: { type: Date, required: true },
    endsAt: { type: Date, required: true },
    originalEndsAt: { type: Date, required: true },
    autoExtend: {
      enabled: { type: Boolean, default: true },
      windowSeconds: { type: Number, default: 120 },
      extendSeconds: { type: Number, default: 120 },
      maxExtensions: { type: Number, default: 20 },
    },
    extensionCount: { type: Number, default: 0 },
    directOffersEnabled: { type: Boolean, default: false },
    requireVerification: { type: Boolean, default: true },
    terms: { type: String, default: "", maxlength: 3000 },
    currentHighestBid: { type: Number, default: 0 },
    highestBidId: { type: Schema.Types.ObjectId, ref: "Bid", default: null },
    highestBidderId: { type: Schema.Types.ObjectId, ref: "User", default: null },
    bidCount: { type: Number, default: 0 },
    bidderSeq: { type: Number, default: 0 },
    version: { type: Number, default: 0 },
    pausedAt: { type: Date, default: null },
    result: {
      type: new Schema(
        {
          outcome: { type: String, enum: ["NO_BIDS", "RESERVE_NOT_MET", "RESERVE_MET"], required: true },
          closedAt: { type: Date, required: true },
          winningBidId: { type: Schema.Types.ObjectId, ref: "Bid", default: null },
          winnerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
          amount: { type: Number, default: null },
          decisionDueAt: { type: Date, default: null },
        },
        { _id: false }
      ),
      default: null,
    },
    sale: {
      type: new Schema(
        {
          acceptedAt: Date,
          acceptedBidId: { type: Schema.Types.ObjectId, ref: "Bid", default: null },
          acceptedOfferId: { type: Schema.Types.ObjectId, ref: "AuctionOffer", default: null },
          buyerId: { type: Schema.Types.ObjectId, ref: "User", default: null },
          amount: Number,
          dealRoomId: { type: Schema.Types.ObjectId, ref: "DealRoom", default: null },
          completedAt: Date,
        },
        { _id: false }
      ),
      default: null,
    },
    cancelReason: { type: String, default: "" },
  },
  { timestamps: true }
);

// One open auction per listing, enforced by the database rather than by a read-then-write check.
AuctionSchema.index({ listingId: 1 }, { unique: true, partialFilterExpression: { open: true }, name: "one_open_auction_per_listing" });
// The lifecycle sweep looks these up.
AuctionSchema.index({ status: 1, endsAt: 1 });
AuctionSchema.index({ status: 1, startsAt: 1 });
AuctionSchema.index({ "result.decisionDueAt": 1 }, { sparse: true });

AuctionSchema.pre("validate", function () {
  this.open = OPEN_STATUSES.includes(this.status);
});

export const Auction: Model<IAuction> =
  (mongoose.models.Auction as Model<IAuction>) || mongoose.model<IAuction>("Auction", AuctionSchema);
