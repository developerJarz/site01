import "server-only";
import { connectToDatabase } from "../db";
import { Auction } from "../models/Auction";
import { Bid } from "../models/Bid";
import { AuctionEvent } from "../models/AuctionEvent";
import { AuctionOffer } from "../models/AuctionOffer";
import { permissionsForRole } from "../staff-roles";
import { isVerificationActive, publicAuction } from "./rules";
import { syncAuction, verificationFor, type Actor } from "./service";
import type { SessionUser } from "../http";
import type { Permission } from "../permissions";

export async function actorFor(user: SessionUser): Promise<Actor> {
  const permissions: Permission[] = await permissionsForRole(user.role).catch(() => []);
  return { id: user.id, role: user.role, isStaff: permissions.includes("auctions.manage") };
}

/** Public bid history: amounts, per-auction labels and times only. */
export async function publicBids(auctionId: string, limit = 30) {
  const bids = await Bid.find({ auctionId }).sort({ createdAt: -1 }).limit(limit).select("bidderLabel amount createdAt status extendedAuction").lean();
  return bids.map((b) => ({ id: String(b._id), label: b.bidderLabel, amount: b.amount, at: b.createdAt, leading: b.status === "LEADING" || b.status === "WON" || b.status === "ACCEPTED", extended: b.extendedAuction }));
}

/**
 * Everything the bidding panel on a car page needs, for one viewer. Private data appears only for
 * the viewer's own bids and offers; the seller gets a link to the management page instead.
 */
export async function liveAuctionView(auctionId: string, viewer: SessionUser | null) {
  await connectToDatabase();
  const synced = await syncAuction(auctionId);
  if (!synced) return null;
  const now = new Date();
  const a = publicAuction(synced, now);
  const isSeller = !!viewer && String(synced.sellerId) === viewer.id;
  const [bids, events] = await Promise.all([
    publicBids(auctionId),
    AuctionEvent.find({ auctionId, public: true, type: { $in: ["EXTENDED", "PAUSED", "RESUMED", "CANCELLED", "STARTED", "CLOSED"] } })
      .sort({ createdAt: -1 }).limit(10).select("type data createdAt").lean(),
  ]);
  let me: Record<string, unknown> | null = null;
  if (viewer && !isSeller) {
    const [myBest, verification, offers] = await Promise.all([
      Bid.findOne({ auctionId, bidderId: viewer.id }).sort({ amount: -1 }).select("amount status bidderLabel").lean(),
      verificationFor(viewer.id),
      AuctionOffer.find({ auctionId, buyerId: viewer.id }).sort({ createdAt: -1 }).limit(5).select("kind fromRole amount status expiresAt message createdAt").lean(),
    ]);
    me = {
      myHighestBid: myBest?.amount ?? null,
      myLabel: myBest?.bidderLabel ?? null,
      isLeading: !!synced.highestBidderId && String(synced.highestBidderId) === viewer.id,
      verificationStatus: verification?.status || "NOT_SUBMITTED",
      verified: isVerificationActive(verification ? { status: verification.status, expiresAt: verification.expiresAt } : null, now),
      hasPhone: !!verification?.phone,
      offers: offers.map((o) => ({ id: String(o._id), kind: o.kind, fromRole: o.fromRole, amount: o.amount, status: o.status, expiresAt: o.expiresAt, message: o.message, createdAt: o.createdAt })),
    };
  }
  return {
    auction: a,
    bids,
    events: events.map((e) => ({ type: e.type, at: e.createdAt, data: e.type === "EXTENDED" ? { to: e.data.to } : {} })),
    viewer: { signedIn: !!viewer, isSeller, ...(me || {}) },
    serverTime: now.toISOString(),
  };
}

export async function auctionForListing(listingId: string) {
  await connectToDatabase();
  return Auction.findOne({ listingId }).sort({ createdAt: -1 }).select("_id status").lean();
}
