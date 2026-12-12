import "server-only";
import mongoose, { Types, type ClientSession } from "mongoose";
import { connectToDatabase } from "../db";
import { Auction, type IAuction } from "../models/Auction";
import { Bid } from "../models/Bid";
import { AuctionEvent, type AuctionEventType } from "../models/AuctionEvent";
import { AuctionOffer, type IAuctionOffer } from "../models/AuctionOffer";
import { BidderVerification } from "../models/BidderVerification";
import { Listing } from "../models/Listing";
import { User } from "../models/User";
import { DealRoom } from "../models/DealRoom";
import { notify } from "../notifications";
import { audit } from "../audit";
import { ApiError } from "../api-error";
import { hashIp } from "../identity/crypto";
import {
  AuctionRuleError, LIMITS, OPEN_STATUSES, effectiveStatus, extensionFor, isVerificationActive, minimumNextBid,
  parseAuctionConfig, settlementOutcome, statusAfterClose, validateBid, type AuctionStatus,
} from "./rules";

const taka = (n: number) => `৳${Math.round(n).toLocaleString("en-IN")}`;

class StaleRead extends Error {}

/** Runs `fn` in a MongoDB transaction, retrying when another writer got there first. */
export async function withTransaction<T>(fn: (s: ClientSession) => Promise<T>, attempts = 5): Promise<T> {
  await connectToDatabase();
  for (let i = 0; i < attempts; i++) {
    const session = await mongoose.startSession();
    try {
      let out: T | undefined;
      await session.withTransaction(async () => {
        out = await fn(session);
      }, { readConcern: { level: "snapshot" }, writeConcern: { w: "majority" } });
      return out as T;
    } catch (error) {
      if (error instanceof StaleRead && i < attempts - 1) {
        await new Promise((r) => setTimeout(r, 15 + Math.random() * 40 * (i + 1)));
        continue;
      }
      if (error instanceof StaleRead) throw new ApiError("Bidding is very busy on this car right now. Please try again.", 409, "BUSY");
      throw error;
    } finally {
      await session.endSession();
    }
  }
  throw new ApiError("Please try again.", 409, "BUSY");
}

async function event(
  s: ClientSession | undefined,
  auctionId: Types.ObjectId | string,
  type: AuctionEventType,
  data: Record<string, unknown> = {},
  opts: { public?: boolean; actorId?: string | Types.ObjectId | null; actorRole?: "system" | "seller" | "buyer" | "staff" } = {}
) {
  await AuctionEvent.create([{ auctionId, type, data, public: !!opts.public, actorId: opts.actorId || null, actorRole: opts.actorRole || "system" }], s ? { session: s } : {});
}

const isDuplicateKey = (e: unknown, index?: string) =>
  !!e && typeof e === "object" && (e as { code?: number }).code === 11000 && (!index || String((e as { message?: string }).message).includes(index));

export async function verificationFor(userId: string) {
  await connectToDatabase();
  return BidderVerification.findOne({ userId }).select("status expiresAt phone phoneVerified shareContactWithSellers").lean();
}

/* ─────────────────────────── Setup ─────────────────────────── */

export interface Actor {
  id: string;
  role: string;
  isStaff: boolean;
}

async function loadOwnedListing(listingId: string, actor: Actor) {
  const listing = await Listing.findById(listingId).select("sellerId status price title slug saleType auctionId");
  if (!listing) throw new ApiError("Car not found.", 404);
  if (!actor.isStaff && String(listing.sellerId) !== actor.id) throw new ApiError("You can only set up bidding on your own car.", 403);
  if (listing.status === "sold" || listing.status === "removed") throw new ApiError("This car is no longer listed.", 409);
  return listing;
}

export async function createAuction(listingId: string, actor: Actor, body: unknown) {
  await connectToDatabase();
  const now = new Date();
  const listing = await loadOwnedListing(listingId, actor);
  const cfg = parseAuctionConfig(body, now, listing.price);
  // A listing still waiting for approval gets a draft auction that starts when the car goes live.
  const status: AuctionStatus = listing.status !== "active" ? "DRAFT" : cfg.startsAt <= now ? "ACTIVE" : "SCHEDULED";
  try {
    return await withTransaction(async (s) => {
      const [auction] = await Auction.create(
        [{
          listingId: listing._id,
          sellerId: listing.sellerId,
          status,
          open: true,
          startingPrice: cfg.startingPrice,
          minIncrement: cfg.minIncrement,
          reservePrice: cfg.reservePrice,
          askingPriceAtStart: listing.price,
          startsAt: cfg.startsAt,
          endsAt: cfg.endsAt,
          originalEndsAt: cfg.endsAt,
          autoExtend: cfg.autoExtend,
          directOffersEnabled: cfg.directOffersEnabled,
          requireVerification: cfg.requireVerification,
          terms: cfg.terms,
        }],
        { session: s }
      );
      await Listing.updateOne({ _id: listing._id }, { $set: { saleType: cfg.directOffersEnabled ? "both" : "auction", auctionId: auction._id } }, { session: s });
      await event(s, auction._id, "CREATED", { status }, { actorId: actor.id, actorRole: actor.isStaff ? "staff" : "seller" });
      if (status === "ACTIVE") await event(s, auction._id, "STARTED", {}, { public: true });
      return auction;
    });
  } catch (error) {
    if (isDuplicateKey(error, "one_open_auction_per_listing")) throw new ApiError("This car already has bidding set up.", 409);
    throw error;
  }
}

/** Sellers may change settings only until the first bid. After that, prices and deadlines are locked. */
export async function updateAuctionConfig(auctionId: string, actor: Actor, body: unknown) {
  await connectToDatabase();
  const now = new Date();
  const a = await Auction.findById(auctionId);
  if (!a) throw new ApiError("Auction not found.", 404);
  if (!actor.isStaff && String(a.sellerId) !== actor.id) throw new ApiError("Only the seller can change this auction.", 403);
  if (a.bidCount > 0) throw new ApiError("Bids have been placed, so the bidding settings are locked.", 409, "LOCKED");
  if (!["DRAFT", "SCHEDULED", "ACTIVE", "PAUSED"].includes(a.status)) throw new ApiError("This auction can no longer be changed.", 409);
  const listing = await Listing.findById(a.listingId).select("price status");
  const cfg = parseAuctionConfig(body, now, listing?.price);
  const status: AuctionStatus = a.status === "DRAFT" || a.status === "PAUSED" ? a.status : cfg.startsAt <= now ? "ACTIVE" : "SCHEDULED";
  const res = await Auction.updateOne(
    { _id: a._id, version: a.version, bidCount: 0 },
    {
      $set: {
        status, startingPrice: cfg.startingPrice, minIncrement: cfg.minIncrement, reservePrice: cfg.reservePrice,
        startsAt: cfg.startsAt, endsAt: cfg.endsAt, originalEndsAt: cfg.endsAt, autoExtend: cfg.autoExtend,
        directOffersEnabled: cfg.directOffersEnabled, requireVerification: cfg.requireVerification, terms: cfg.terms,
      },
      $inc: { version: 1 },
    }
  );
  // A bid that landed between the read and the write wins: the settings stay as they were.
  if (res.modifiedCount !== 1) throw new ApiError("Bids have been placed, so the bidding settings are locked.", 409, "LOCKED");
  await Listing.updateOne({ _id: a.listingId }, { $set: { saleType: cfg.directOffersEnabled ? "both" : "auction" } });
  await event(undefined, a._id, "UPDATED", {}, { actorId: actor.id, actorRole: actor.isStaff ? "staff" : "seller" });
  return Auction.findById(a._id).select("+reservePrice").lean();
}

/* ─────────────────────────── Lifecycle ─────────────────────────── */

/**
 * Applies anything that time alone has made due: a draft whose car was approved, a scheduled start,
 * or a close. Safe to call from every read; each transition is a conditional update, so only one
 * caller performs it.
 */
export async function syncAuction(auctionId: string | Types.ObjectId, now = new Date()) {
  await connectToDatabase();
  let a = await Auction.findById(auctionId).select("+reservePrice").lean();
  if (!a) return null;
  if (a.status === "DRAFT") {
    const listing = await Listing.findById(a.listingId).select("status").lean();
    if (listing?.status === "active") {
      const duration = a.originalEndsAt.getTime() - a.startsAt.getTime();
      const startsAt = a.startsAt < now ? now : a.startsAt;
      const endsAt = a.endsAt.getTime() - startsAt.getTime() < LIMITS.minDurationMs ? new Date(startsAt.getTime() + duration) : a.endsAt;
      const next: AuctionStatus = startsAt <= now ? "ACTIVE" : "SCHEDULED";
      const r = await Auction.updateOne({ _id: a._id, status: "DRAFT", version: a.version }, { $set: { status: next, startsAt, endsAt, originalEndsAt: endsAt }, $inc: { version: 1 } });
      if (r.modifiedCount && next === "ACTIVE") await event(undefined, a._id, "STARTED", {}, { public: true });
      a = await Auction.findById(auctionId).select("+reservePrice").lean();
      if (!a) return null;
    }
  }
  const due = effectiveStatus(a, now);
  if (due === a.status) return a;
  if (due === "ACTIVE") {
    const r = await Auction.updateOne({ _id: a._id, status: "SCHEDULED", startsAt: { $lte: now } }, { $set: { status: "ACTIVE" }, $inc: { version: 1 } });
    if (r.modifiedCount) {
      await event(undefined, a._id, "STARTED", {}, { public: true });
    }
  } else if (due === "ENDED") {
    await closeAuction(a._id, now);
  }
  // Includes the reserve so callers can work out "reserve met"; publicAuction() never passes the amount on.
  return Auction.findById(auctionId).select("+reservePrice").lean();
}

/** Closes bidding exactly once and records the result. Notifications go out only from the caller that closed it. */
export async function closeAuction(auctionId: Types.ObjectId | string, now = new Date()) {
  const closed = await withTransaction(async (s) => {
    const a = await Auction.findOne({ _id: auctionId, status: { $in: ["ACTIVE", "SCHEDULED"] }, endsAt: { $lte: now } })
      .select("+reservePrice").session(s);
    if (!a) return null;
    const outcome = settlementOutcome(a.bidCount ? a.currentHighestBid : null, a.reservePrice);
    const status = statusAfterClose(outcome);
    const result = {
      outcome,
      closedAt: now,
      winningBidId: a.highestBidId || null,
      winnerId: a.highestBidderId || null,
      amount: a.bidCount ? a.currentHighestBid : null,
      decisionDueAt: status === "ENDED" ? new Date(now.getTime() + LIMITS.sellerDecisionMs) : null,
    };
    const r = await Auction.updateOne(
      { _id: a._id, version: a.version, status: a.status },
      { $set: { status, open: OPEN_STATUSES.includes(status), result }, $inc: { version: 1 } },
      { session: s }
    );
    if (r.modifiedCount !== 1) throw new StaleRead();
    if (a.highestBidId) await Bid.updateOne({ _id: a.highestBidId }, { $set: { status: "WON" } }, { session: s });
    await Bid.updateMany({ auctionId: a._id, _id: { $ne: a.highestBidId }, status: { $in: ["LEADING", "OUTBID"] } }, { $set: { status: "LOST" } }, { session: s });
    await event(s, a._id, "CLOSED", { bidCount: a.bidCount }, { public: true });
    if (status === "UNSOLD") {
      await event(s, a._id, "UNSOLD", { reason: "NO_BIDS" });
      await Listing.updateOne({ _id: a.listingId, auctionId: a._id }, { $set: { saleType: "fixed" } }, { session: s });
    }
    await audit({ action: "auction.close", targetType: "auction", targetId: String(a._id), details: { outcome, amount: result.amount } }, s);
    const losers = (await Bid.distinct("bidderId", { auctionId: a._id }).session(s)).map(String).filter((id) => id !== String(a.highestBidderId));
    return { a, outcome, losers, amount: result.amount };
  });
  if (!closed) return false;
  const { a, outcome, losers, amount } = closed;
  const listing = await Listing.findById(a.listingId).select("title slug").lean();
  const title = listing?.title || "your car";
  const link = `/dashboard/my-listings/${a.listingId}/bids`;
  if (outcome === "NO_BIDS") {
    await notify([a.sellerId], { type: "AUCTION_CLOSED", title: `Bidding closed on ${title}`, body: "No bids were placed. Your car stays listed at its asking price.", link, email: true });
    return true;
  }
  await notify([a.sellerId], {
    type: "AUCTION_CLOSED",
    title: `Bidding closed on ${title}: highest bid ${taka(amount!)}`,
    body: outcome === "RESERVE_MET"
      ? "The highest bid met your reserve. Review and accept it to start the sale."
      : "The highest bid is below your reserve. You can accept it, send a counteroffer, or decline.",
    link,
    email: true,
  });
  await notify([a.highestBidderId], {
    type: "AUCTION_WON",
    title: `You're the highest bidder on ${title}`,
    body: `Your bid of ${taka(amount!)} is the highest. The seller now reviews it; nothing is sold until they accept.`,
    link: "/dashboard?view=bids",
    email: true,
  });
  await notify(losers, { type: "AUCTION_LOST", title: `Bidding closed on ${title}`, body: `The winning bid was higher than yours.`, link: `/cars/${listing?.slug || ""}` });
  return true;
}

/* ─────────────────────────── Bidding ─────────────────────────── */

export interface PlaceBidInput {
  auctionId: string;
  userId: string;
  amount: unknown;
  idempotencyKey: string;
  contactConsent: boolean;
  ip: string;
}

export async function placeBid(input: PlaceBidInput) {
  await connectToDatabase();
  const replay = await Bid.findOne({ bidderId: input.userId, idempotencyKey: input.idempotencyKey }).lean();
  if (replay) {
    if (String(replay.auctionId) !== input.auctionId) throw new ApiError("Reload the page and try again.", 409, "IDEMPOTENCY_KEY");
    return { bid: replay, replayed: true, extended: replay.extendedAuction };
  }

  // Make sure a scheduled start or an overdue close has been applied before judging the bid.
  await syncAuction(input.auctionId);

  const [user, verification] = await Promise.all([
    User.findById(input.userId).select("status phone").lean(),
    verificationFor(input.userId),
  ]);
  if (!user) throw new ApiError("Account not found.", 401);

  let previousLeader: string | null = null;
  let outcome: { bid: any; extended: boolean; auction: IAuction; newEndsAt: Date | null; replayed: boolean };
  try {
    outcome = await withTransaction(async (s) => {
      const now = new Date();
      // A concurrent retry of this same request may have committed while we waited: return it.
      const earlier = await Bid.findOne({ bidderId: input.userId, idempotencyKey: input.idempotencyKey }).session(s).lean();
      if (earlier) return { bid: earlier, extended: earlier.extendedAuction, auction: null as unknown as IAuction, newEndsAt: null, replayed: true };
      const a = await Auction.findById(input.auctionId).session(s);
      if (!a) throw new ApiError("Auction not found.", 404);
      const amount = validateBid(a, {
        userId: input.userId,
        sellerId: String(a.sellerId),
        accountSuspended: user.status === "suspended",
        verification: verification ? { status: verification.status, expiresAt: verification.expiresAt } : null,
        requireVerification: a.requireVerification,
      }, input.amount, now);

      const prior = await Bid.findOne({ auctionId: a._id, bidderId: input.userId }).select("bidderLabel").session(s).lean();
      const label = prior?.bidderLabel || `Bidder ${a.bidderSeq + 1}`;
      const newEndsAt = extensionFor(a, now);
      const bidId = new Types.ObjectId();
      const r = await Auction.updateOne(
        { _id: a._id, version: a.version, status: { $in: ["ACTIVE", "SCHEDULED"] }, startsAt: { $lte: now }, endsAt: { $gt: now } },
        {
          $set: { status: "ACTIVE", currentHighestBid: amount, highestBidId: bidId, highestBidderId: new Types.ObjectId(input.userId), ...(newEndsAt ? { endsAt: newEndsAt } : {}) },
          $inc: { version: 1, bidCount: 1, bidderSeq: prior ? 0 : 1, extensionCount: newEndsAt ? 1 : 0 },
        },
        { session: s }
      );
      if (r.modifiedCount !== 1) throw new StaleRead();

      previousLeader = a.highestBidderId && String(a.highestBidderId) !== input.userId ? String(a.highestBidderId) : null;
      if (a.highestBidId) await Bid.updateOne({ _id: a.highestBidId }, { $set: { status: "OUTBID" } }, { session: s });
      const phone = input.contactConsent ? verification?.phone || user.phone || "" : "";
      const [bid] = await Bid.create(
        [{
          _id: bidId, auctionId: a._id, listingId: a.listingId, bidderId: input.userId, bidderLabel: label, amount,
          previousHighest: a.bidCount ? a.currentHighestBid : 0, status: "LEADING", idempotencyKey: input.idempotencyKey,
          contactConsent: input.contactConsent && !!phone, contactPhone: phone || undefined, extendedAuction: !!newEndsAt,
          ipHash: hashIp(input.ip),
        }],
        { session: s }
      );
      await event(s, a._id, "BID_PLACED", { amount, bidderLabel: label, bidId: String(bidId) }, { public: true, actorId: input.userId, actorRole: "buyer" });
      if (newEndsAt) await event(s, a._id, "EXTENDED", { from: a.endsAt, to: newEndsAt, bySeconds: a.autoExtend.extendSeconds }, { public: true });
      return { bid: bid.toObject(), extended: !!newEndsAt, auction: a.toObject(), newEndsAt, replayed: false };
    });
  } catch (error) {
    const original = await Bid.findOne({ bidderId: input.userId, idempotencyKey: input.idempotencyKey }).lean();
    if (original && String(original.auctionId) === input.auctionId) return { bid: original, replayed: true, extended: original.extendedAuction };
    if (isDuplicateKey(error, "one_bid_per_amount")) throw new ApiError("Someone just bid that amount. Enter a higher bid.", 409, "OUTBID");
    throw error;
  }

  if (outcome.replayed) return { bid: outcome.bid, replayed: true, extended: outcome.extended };
  const listing = await Listing.findById(outcome.auction.listingId).select("title slug").lean();
  const amountText = taka(outcome.bid.amount);
  await Promise.all([
    notify([previousLeader], {
      type: "OUTBID",
      title: `You've been outbid on ${listing?.title || "a car"}`,
      body: `The highest bid is now ${amountText}.`,
      link: `/cars/${listing?.slug || ""}#bidding`,
      dedupeKey: `outbid:${outcome.auction._id}`,
    }),
    notify([outcome.auction.sellerId], {
      type: "BID_PLACED",
      title: `New bid on ${listing?.title || "your car"}: ${amountText}`,
      body: outcome.extended ? "It came in the closing minutes, so bidding was extended." : "",
      link: `/dashboard/my-listings/${outcome.auction.listingId}/bids`,
      dedupeKey: `bids:${outcome.auction._id}`,
    }),
  ]);
  return { bid: outcome.bid, replayed: false, extended: outcome.extended };
}

/* ─────────────────────────── Sale ─────────────────────────── */

/** Statuses in which a sale may still be agreed. A live auction with bids must finish first. */
function assertCanAgreeSale(a: IAuction) {
  if (a.status === "ENDED") return;
  if (["SCHEDULED", "ACTIVE", "PAUSED", "DRAFT"].includes(a.status) && a.bidCount === 0) return;
  if (["SCHEDULED", "ACTIVE", "PAUSED"].includes(a.status)) {
    throw new ApiError("Bidding is live with bids on this car. You can agree a sale once bidding closes.", 409, "LIVE_WITH_BIDS");
  }
  throw new ApiError("This auction can't be sold any more.", 409);
}

async function agreeSale(
  s: ClientSession,
  a: IAuction,
  sale: { buyerId: string; amount: number; bidId?: string | null; offerId?: string | null; actorId: string },
) {
  assertCanAgreeSale(a);
  const now = new Date();
  const dealId = new Types.ObjectId();
  const r = await Auction.updateOne(
    { _id: a._id, version: a.version, status: a.status },
    {
      $set: {
        status: "PENDING_SALE", open: true,
        sale: { acceptedAt: now, acceptedBidId: sale.bidId || null, acceptedOfferId: sale.offerId || null, buyerId: sale.buyerId, amount: sale.amount, dealRoomId: dealId },
      },
      $inc: { version: 1 },
    },
    { session: s }
  );
  if (r.modifiedCount !== 1) throw new StaleRead();
  if (sale.bidId) await Bid.updateOne({ _id: sale.bidId }, { $set: { status: "ACCEPTED" } }, { session: s });
  await Bid.updateMany({ auctionId: a._id, status: "WON", _id: { $ne: sale.bidId || null } }, { $set: { status: "DECLINED" } }, { session: s });
  await AuctionOffer.updateMany({ auctionId: a._id, status: "PENDING", _id: { $ne: sale.offerId || null } }, { $set: { status: "SUPERSEDED", respondedAt: now } }, { session: s });
  await DealRoom.create(
    [{
      _id: dealId, listingId: a.listingId, sellerId: a.sellerId, buyerId: sale.buyerId, bidId: sale.bidId || undefined, agreedPrice: sale.amount,
      status: "offer_accepted",
      timeline: [{ status: "Offer Accepted", date: now, note: `Sale agreed at ${taka(sale.amount)}. Inspect the car and papers before paying.`, updatedBy: "seller" }],
    }],
    { session: s }
  );
  await event(s, a._id, "ACCEPTED", { amount: sale.amount, bidId: sale.bidId, offerId: sale.offerId }, { actorId: sale.actorId });
  await audit({ actorId: sale.actorId, action: "auction.sale_agreed", targetType: "auction", targetId: String(a._id), subjectUserId: sale.buyerId, details: { amount: sale.amount, bidId: sale.bidId, offerId: sale.offerId } }, s);
  return dealId;
}

async function saleNotifications(a: IAuction, buyerId: string, amount: number, dealId: Types.ObjectId) {
  const listing = await Listing.findById(a.listingId).select("title").lean();
  await notify([buyerId], {
    type: "SALE_ACCEPTED",
    title: `The seller accepted ${taka(amount)} for ${listing?.title || "the car"}`,
    body: "A private deal room is open. Inspect the car and its papers before any payment.",
    link: `/deals/${dealId}`,
    email: true,
  });
  const declined = await Bid.distinct("bidderId", { auctionId: a._id, status: "DECLINED" });
  await notify(declined.map(String).filter((id) => id !== buyerId), {
    type: "SALE_DECLINED", title: `The seller chose another offer for ${listing?.title || "the car"}`, link: "/dashboard?view=bids",
  });
}

/** The seller accepts the highest bid after bidding closes. This starts a sale; it is not yet a completed sale. */
export async function acceptWinningBid(auctionId: string, sellerId: string) {
  const res = await withTransaction(async (s) => {
    const a = await Auction.findById(auctionId).session(s);
    if (!a) throw new ApiError("Auction not found.", 404);
    if (String(a.sellerId) !== sellerId) throw new ApiError("Only the seller can accept bids.", 403);
    if (a.status !== "ENDED" || !a.result?.winningBidId) throw new ApiError("There's no closed bidding result to accept.", 409);
    const bid = await Bid.findById(a.result.winningBidId).session(s);
    if (!bid || bid.status !== "WON") throw new ApiError("The highest bid is no longer available.", 409);
    const dealId = await agreeSale(s, a.toObject(), { buyerId: String(bid.bidderId), amount: bid.amount, bidId: String(bid._id), actorId: sellerId });
    return { a: a.toObject(), buyerId: String(bid.bidderId), amount: bid.amount, dealId };
  });
  await saleNotifications(res.a, res.buyerId, res.amount, res.dealId);
  return { dealId: String(res.dealId) };
}

/** The seller turns down the closed result. The car stays listed at its asking price. */
export async function declineResult(auctionId: string, sellerId: string, systemReason?: string) {
  const res = await withTransaction(async (s) => {
    const a = await Auction.findById(auctionId).session(s);
    if (!a) throw new ApiError("Auction not found.", 404);
    if (!systemReason && String(a.sellerId) !== sellerId) throw new ApiError("Only the seller can decline.", 403);
    if (a.status !== "ENDED") throw new ApiError("Only a closed auction can be declined.", 409);
    const r = await Auction.updateOne({ _id: a._id, version: a.version, status: "ENDED" }, { $set: { status: "UNSOLD", open: false }, $inc: { version: 1 } }, { session: s });
    if (r.modifiedCount !== 1) throw new StaleRead();
    await Bid.updateMany({ auctionId: a._id, status: "WON" }, { $set: { status: "DECLINED" } }, { session: s });
    await AuctionOffer.updateMany({ auctionId: a._id, status: "PENDING" }, { $set: { status: "SUPERSEDED", respondedAt: new Date() } }, { session: s });
    await Listing.updateOne({ _id: a.listingId, auctionId: a._id }, { $set: { saleType: "fixed" } }, { session: s });
    await event(s, a._id, "DECLINED", { reason: systemReason || "seller" }, { actorId: systemReason ? null : sellerId, actorRole: systemReason ? "system" : "seller" });
    await event(s, a._id, "UNSOLD", {});
    return a.toObject();
  });
  const listing = await Listing.findById(res.listingId).select("title").lean();
  await notify([res.highestBidderId], {
    type: "SALE_DECLINED",
    title: `The seller didn't accept the highest bid for ${listing?.title || "the car"}`,
    body: systemReason ? "The seller didn't respond in time." : "",
    link: "/dashboard?view=bids",
    email: true,
  });
}

/** Called when the deal room is completed or cancelled. */
export async function finishSale(dealRoomId: string, completed: boolean) {
  await connectToDatabase();
  const a = await Auction.findOne({ "sale.dealRoomId": dealRoomId, status: "PENDING_SALE" });
  if (!a) return;
  await withTransaction(async (s) => {
    const status: AuctionStatus = completed ? "SOLD" : "UNSOLD";
    const r = await Auction.updateOne(
      { _id: a._id, status: "PENDING_SALE", version: a.version },
      { $set: { status, open: false, ...(completed ? { "sale.completedAt": new Date() } : {}) }, $inc: { version: 1 } },
      { session: s }
    );
    if (r.modifiedCount !== 1) throw new StaleRead();
    if (completed) await Listing.updateOne({ _id: a.listingId }, { $set: { status: "sold" } }, { session: s });
    else await Listing.updateOne({ _id: a.listingId, auctionId: a._id }, { $set: { saleType: "fixed" } }, { session: s });
    await event(s, a._id, completed ? "SOLD" : "UNSOLD", { dealRoomId });
  });
}

/* ─────────────────────────── Offers ─────────────────────────── */

function offerAllowedOn(a: IAuction) {
  return ["SCHEDULED", "ACTIVE", "PAUSED", "ENDED"].includes(a.status);
}

/** A buyer's direct offer, when the seller turned direct offers on. */
export async function makeDirectOffer(input: { auctionId: string; buyerId: string; amount: unknown; message: string; idempotencyKey: string }) {
  await connectToDatabase();
  await syncAuction(input.auctionId);
  const a = await Auction.findById(input.auctionId).lean();
  if (!a) throw new ApiError("Auction not found.", 404);
  if (!a.directOffersEnabled) throw new ApiError("The seller isn't taking direct offers on this car.", 409);
  if (!offerAllowedOn(a)) throw new ApiError("This car isn't taking offers any more.", 409);
  if (String(a.sellerId) === input.buyerId) throw new ApiError("You can't make an offer on your own car.", 403);
  const [user, verification] = await Promise.all([User.findById(input.buyerId).select("status").lean(), verificationFor(input.buyerId)]);
  if (!user || user.status === "suspended") throw new ApiError("Your account can't make offers right now.", 403);
  if (a.requireVerification && !isVerificationActive(verification ? { status: verification.status, expiresAt: verification.expiresAt } : null, new Date())) {
    throw new ApiError("Verify your identity before making an offer.", 403, "VERIFICATION_REQUIRED");
  }
  const amount = Math.round(Number(input.amount));
  if (!Number.isInteger(amount) || amount < a.startingPrice || amount > LIMITS.maxPrice) {
    throw new ApiError(`Offers start at ${taka(a.startingPrice)}.`, 400);
  }
  const now = new Date();
  try {
    const offer = await withTransaction(async (s) => {
      await AuctionOffer.updateMany({ auctionId: a._id, buyerId: input.buyerId, fromRole: "BUYER", status: "PENDING" }, { $set: { status: "SUPERSEDED", respondedAt: now } }, { session: s });
      const [o] = await AuctionOffer.create([{
        auctionId: a._id, listingId: a.listingId, sellerId: a.sellerId, buyerId: input.buyerId, kind: "DIRECT_OFFER", fromRole: "BUYER",
        amount, message: input.message.slice(0, 500), expiresAt: new Date(now.getTime() + LIMITS.offerTtlMs), idempotencyKey: input.idempotencyKey,
      }], { session: s });
      await event(s, a._id, "OFFER_MADE", { offerId: String(o._id), amount }, { actorId: input.buyerId, actorRole: "buyer" });
      return o.toObject();
    });
    const listing = await Listing.findById(a.listingId).select("title").lean();
    await notify([a.sellerId], { type: "OFFER_RECEIVED", title: `New offer of ${taka(amount)} for ${listing?.title || "your car"}`, link: `/dashboard/my-listings/${a.listingId}/bids`, email: true });
    return offer;
  } catch (error) {
    if (isDuplicateKey(error, "offer_idempotency")) {
      return AuctionOffer.findOne({ auctionId: a._id, buyerId: input.buyerId, idempotencyKey: input.idempotencyKey }).lean();
    }
    throw error;
  }
}

/** The seller answers a bid (after close) or a buyer's offer with a different price. The bid itself is untouched. */
export async function makeCounterOffer(input: { sellerId: string; auctionId: string; bidId?: string; offerId?: string; amount: unknown; message: string; idempotencyKey: string }) {
  await connectToDatabase();
  const a = await Auction.findById(input.auctionId).lean();
  if (!a) throw new ApiError("Auction not found.", 404);
  if (String(a.sellerId) !== input.sellerId) throw new ApiError("Only the seller can send a counteroffer.", 403);
  if (!offerAllowedOn(a)) throw new ApiError("This auction is closed to offers.", 409);
  const amount = Math.round(Number(input.amount));
  if (!Number.isInteger(amount) || amount <= 0 || amount > LIMITS.maxPrice) throw new ApiError("Enter a valid amount in taka.");

  let buyerId: string;
  let baseAmount: number;
  if (input.bidId) {
    if (a.status !== "ENDED") throw new ApiError("You can counter a bid once bidding has closed.", 409);
    const bid = await Bid.findOne({ _id: input.bidId, auctionId: a._id }).lean();
    if (!bid) throw new ApiError("Bid not found.", 404);
    buyerId = String(bid.bidderId);
    baseAmount = bid.amount;
  } else if (input.offerId) {
    const o = await AuctionOffer.findOne({ _id: input.offerId, auctionId: a._id, fromRole: "BUYER", status: "PENDING" }).lean();
    if (!o) throw new ApiError("That offer is no longer open.", 409);
    buyerId = String(o.buyerId);
    baseAmount = o.amount;
  } else {
    throw new ApiError("Choose the bid or offer you're answering.");
  }
  if (amount <= baseAmount) throw new ApiError(`A counteroffer must be higher than ${taka(baseAmount)}. To take that price, accept it instead.`);

  const now = new Date();
  try {
    const offer = await withTransaction(async (s) => {
      if (input.offerId) {
        const r = await AuctionOffer.updateOne({ _id: input.offerId, status: "PENDING" }, { $set: { status: "SUPERSEDED", respondedAt: now } }, { session: s });
        if (r.modifiedCount !== 1) throw new ApiError("That offer is no longer open.", 409);
      }
      await AuctionOffer.updateMany({ auctionId: a._id, buyerId, fromRole: "SELLER", status: "PENDING" }, { $set: { status: "SUPERSEDED", respondedAt: now } }, { session: s });
      const [o] = await AuctionOffer.create([{
        auctionId: a._id, listingId: a.listingId, sellerId: a.sellerId, buyerId, kind: "COUNTER_OFFER", fromRole: "SELLER", amount,
        message: input.message.slice(0, 500), inReplyToBidId: input.bidId || null, inReplyToOfferId: input.offerId || null,
        expiresAt: new Date(now.getTime() + LIMITS.offerTtlMs), idempotencyKey: input.idempotencyKey,
      }], { session: s });
      await event(s, a._id, "COUNTER_OFFER", { offerId: String(o._id), amount, to: input.bidId ? "bid" : "offer" }, { actorId: input.sellerId, actorRole: "seller" });
      return o.toObject();
    });
    const listing = await Listing.findById(a.listingId).select("title").lean();
    await notify([buyerId], {
      type: "COUNTER_OFFER",
      title: `The seller of ${listing?.title || "a car"} countered at ${taka(amount)}`,
      body: "Accept or decline it from your bids page. It expires in 48 hours.",
      link: "/dashboard?view=bids",
      email: true,
    });
    return offer;
  } catch (error) {
    if (isDuplicateKey(error, "offer_idempotency")) return AuctionOffer.findOne({ auctionId: a._id, buyerId, idempotencyKey: input.idempotencyKey }).lean();
    throw error;
  }
}

/** Accept, reject or withdraw an offer. Only the other party may accept or reject; the maker may withdraw. */
export async function respondToOffer(offerId: string, userId: string, action: "accept" | "reject" | "withdraw") {
  await connectToDatabase();
  const offer = await AuctionOffer.findById(offerId).lean();
  if (!offer) throw new ApiError("Offer not found.", 404);
  const isSeller = String(offer.sellerId) === userId;
  const isBuyer = String(offer.buyerId) === userId;
  if (!isSeller && !isBuyer) throw new ApiError("Offer not found.", 404);
  const maker = offer.fromRole === "BUYER" ? isBuyer : isSeller;
  if (action === "withdraw" ? !maker : maker) throw new ApiError(action === "withdraw" ? "Only the person who made the offer can withdraw it." : "You can't answer your own offer.", 403);
  if (offer.status !== "PENDING") throw new ApiError("This offer is no longer open.", 409);
  const now = new Date();
  if (offer.expiresAt <= now) {
    await expireOffer(offer);
    throw new ApiError("This offer has expired.", 409, "EXPIRED");
  }

  if (action !== "accept") {
    const status = action === "withdraw" ? "WITHDRAWN" : "REJECTED";
    const r = await AuctionOffer.updateOne({ _id: offer._id, status: "PENDING" }, { $set: { status, respondedAt: now } });
    if (r.modifiedCount !== 1) throw new ApiError("This offer is no longer open.", 409);
    await event(undefined, offer.auctionId, "OFFER_REJECTED", { offerId, action }, { actorId: userId, actorRole: isSeller ? "seller" : "buyer" });
    if (action === "reject") {
      await notify([offer.fromRole === "BUYER" ? offer.buyerId : offer.sellerId], {
        type: "OFFER_REJECTED", title: `Your offer of ${taka(offer.amount)} was declined`,
        link: offer.fromRole === "BUYER" ? "/dashboard?view=bids" : `/dashboard/my-listings/${offer.listingId}/bids`,
      });
    }
    return { status };
  }

  if (isBuyer) {
    const a = await Auction.findById(offer.auctionId).select("requireVerification").lean();
    const v = await verificationFor(userId);
    if (a?.requireVerification && !isVerificationActive(v ? { status: v.status, expiresAt: v.expiresAt } : null, now)) {
      throw new ApiError("Your identity verification must be active to accept.", 403, "VERIFICATION_REQUIRED");
    }
  }
  const res = await withTransaction(async (s) => {
    const a = await Auction.findById(offer.auctionId).session(s);
    if (!a) throw new ApiError("Auction not found.", 404);
    const r = await AuctionOffer.updateOne({ _id: offer._id, status: "PENDING", expiresAt: { $gt: now } }, { $set: { status: "ACCEPTED", respondedAt: now } }, { session: s });
    if (r.modifiedCount !== 1) throw new ApiError("This offer is no longer open.", 409);
    const dealId = await agreeSale(s, a.toObject(), { buyerId: String(offer.buyerId), amount: offer.amount, offerId: String(offer._id), actorId: userId });
    await event(s, a._id, "OFFER_ACCEPTED", { offerId, amount: offer.amount }, { actorId: userId, actorRole: isSeller ? "seller" : "buyer" });
    return { a: a.toObject(), dealId };
  });
  await saleNotifications(res.a, String(offer.buyerId), offer.amount, res.dealId);
  if (isBuyer) {
    await notify([offer.sellerId], { type: "OFFER_ACCEPTED", title: `Your counteroffer of ${taka(offer.amount)} was accepted`, link: `/deals/${res.dealId}`, email: true });
  }
  return { status: "ACCEPTED", dealId: String(res.dealId) };
}

async function expireOffer(o: Pick<IAuctionOffer, "_id" | "fromRole" | "buyerId" | "sellerId" | "amount" | "listingId">) {
  const r = await AuctionOffer.updateOne({ _id: o._id, status: "PENDING" }, { $set: { status: "EXPIRED", respondedAt: new Date() } });
  if (r.modifiedCount === 1) {
    await notify([o.fromRole === "BUYER" ? o.buyerId : o.sellerId], {
      type: "OFFER_EXPIRED", title: `Your offer of ${taka(o.amount)} expired without an answer`,
      link: o.fromRole === "BUYER" ? "/dashboard?view=bids" : `/dashboard/my-listings/${o.listingId}/bids`,
    });
  }
}

/* ─────────────────────────── Moderation ─────────────────────────── */

export async function cancelAuction(auctionId: string, actor: Actor, reason: string) {
  const res = await withTransaction(async (s) => {
    const a = await Auction.findById(auctionId).session(s);
    if (!a) throw new ApiError("Auction not found.", 404);
    if (!actor.isStaff) {
      if (String(a.sellerId) !== actor.id) throw new ApiError("Only the seller can cancel this auction.", 403);
      if (a.bidCount > 0) throw new ApiError("Bids have been placed, so only CarHat staff can cancel this auction.", 409, "LOCKED");
    }
    if (!OPEN_STATUSES.includes(a.status)) throw new ApiError("This auction has already finished.", 409);
    const r = await Auction.updateOne({ _id: a._id, version: a.version }, { $set: { status: "CANCELLED", open: false, cancelReason: reason.slice(0, 300) }, $inc: { version: 1 } }, { session: s });
    if (r.modifiedCount !== 1) throw new StaleRead();
    await Bid.updateMany({ auctionId: a._id, status: { $in: ["LEADING", "OUTBID", "WON"] } }, { $set: { status: "VOID" } }, { session: s });
    await AuctionOffer.updateMany({ auctionId: a._id, status: "PENDING" }, { $set: { status: "WITHDRAWN", respondedAt: new Date() } }, { session: s });
    await Listing.updateOne({ _id: a.listingId, auctionId: a._id }, { $set: { saleType: "fixed" } }, { session: s });
    await event(s, a._id, "CANCELLED", { reason: reason.slice(0, 300) }, { public: true, actorId: actor.id, actorRole: actor.isStaff ? "staff" : "seller" });
    await audit({ actorId: actor.id, actorRole: actor.role, action: "auction.cancel", targetType: "auction", targetId: String(a._id), details: { reason, bidCount: a.bidCount } }, s);
    const bidders = (await Bid.distinct("bidderId", { auctionId: a._id }).session(s)).map(String);
    return { a: a.toObject(), bidders };
  });
  if (res.bidders.length) {
    const listing = await Listing.findById(res.a.listingId).select("title").lean();
    await notify(res.bidders, { type: "AUCTION_CANCELLED", title: `Bidding on ${listing?.title || "a car"} was cancelled`, body: "Your bid no longer applies.", link: "/dashboard?view=bids" });
  }
}

export async function pauseAuction(auctionId: string, actor: Actor, reason: string) {
  await connectToDatabase();
  const now = new Date();
  const r = await Auction.updateOne({ _id: auctionId, status: "ACTIVE", endsAt: { $gt: now } }, { $set: { status: "PAUSED", pausedAt: now }, $inc: { version: 1 } });
  if (r.modifiedCount !== 1) throw new ApiError("Only a live auction can be paused.", 409);
  await event(undefined, auctionId, "PAUSED", { reason }, { public: true, actorId: actor.id, actorRole: "staff" });
  await audit({ actorId: actor.id, actorRole: actor.role, action: "auction.pause", targetType: "auction", targetId: auctionId, details: { reason } });
}

/** Resumes a paused auction and gives back the time it spent paused, so nobody loses bidding time. */
export async function resumeAuction(auctionId: string, actor: Actor) {
  await connectToDatabase();
  const a = await Auction.findOne({ _id: auctionId, status: "PAUSED" }).lean();
  if (!a?.pausedAt) throw new ApiError("This auction isn't paused.", 409);
  const now = new Date();
  const endsAt = new Date(a.endsAt.getTime() + (now.getTime() - a.pausedAt.getTime()));
  const r = await Auction.updateOne({ _id: a._id, status: "PAUSED", version: a.version }, { $set: { status: "ACTIVE", pausedAt: null, endsAt }, $inc: { version: 1 } });
  if (r.modifiedCount !== 1) throw new ApiError("The auction changed; reload and try again.", 409);
  await event(undefined, a._id, "RESUMED", { endsAt }, { public: true, actorId: actor.id, actorRole: "staff" });
  await audit({ actorId: actor.id, actorRole: actor.role, action: "auction.resume", targetType: "auction", targetId: auctionId, details: { endsAt } });
}

/** Staff: close bidding now (e.g. a confirmed problem). The normal settlement then runs. */
export async function endAuctionNow(auctionId: string, actor: Actor, reason: string) {
  await connectToDatabase();
  const now = new Date();
  const r = await Auction.updateOne({ _id: auctionId, status: { $in: ["ACTIVE", "SCHEDULED"] } }, { $set: { endsAt: now }, $inc: { version: 1 } });
  if (r.modifiedCount !== 1) throw new ApiError("Only a live or scheduled auction can be ended.", 409);
  await audit({ actorId: actor.id, actorRole: actor.role, action: "auction.end_now", targetType: "auction", targetId: auctionId, details: { reason } });
  await closeAuction(auctionId, now);
}

/* ─────────────────────────── Sweep ─────────────────────────── */

/** Everything time makes due across all auctions. Run by the scheduled job; each step is idempotent. */
export async function sweepAuctions(now = new Date()) {
  await connectToDatabase();
  const out = { started: 0, closed: 0, expiredDecisions: 0, expiredOffers: 0, drafts: 0 };
  const drafts = await Auction.find({ status: "DRAFT" }).select("_id").limit(50).lean();
  for (const d of drafts) {
    const after = await syncAuction(d._id, now);
    if (after && after.status !== "DRAFT") out.drafts++;
  }
  const due = await Auction.find({ status: { $in: ["SCHEDULED", "ACTIVE"] }, $or: [{ startsAt: { $lte: now }, status: "SCHEDULED" }, { endsAt: { $lte: now } }] })
    .select("_id status endsAt").limit(100).lean();
  for (const a of due) {
    if (a.endsAt <= now) {
      if (await closeAuction(a._id, now)) out.closed++;
    } else {
      await syncAuction(a._id, now);
      out.started++;
    }
  }
  const undecided = await Auction.find({ status: "ENDED", "result.decisionDueAt": { $lte: now } }).select("_id sellerId").limit(50).lean();
  for (const a of undecided) {
    try {
      await declineResult(String(a._id), String(a.sellerId), "DECISION_TIMEOUT");
      out.expiredDecisions++;
    } catch (error) {
      console.error("Couldn't expire auction decision", String(a._id), error);
    }
  }
  const offers = await AuctionOffer.find({ status: "PENDING", expiresAt: { $lte: now } }).limit(200).lean();
  for (const o of offers) {
    await expireOffer(o);
    out.expiredOffers++;
  }
  return out;
}

export { minimumNextBid, AuctionRuleError };
