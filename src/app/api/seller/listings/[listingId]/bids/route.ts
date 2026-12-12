import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { Auction } from "@/lib/models/Auction";
import { Bid } from "@/lib/models/Bid";
import { AuctionOffer } from "@/lib/models/AuctionOffer";
import { AuctionEvent } from "@/lib/models/AuctionEvent";
import { BidderVerification } from "@/lib/models/BidderVerification";
import { Listing } from "@/lib/models/Listing";
import { User } from "@/lib/models/User";
import { syncAuction } from "@/lib/auction/service";
import { publicAuction } from "@/lib/auction/rules";
import { ApiError, handle, noStore, objectId, requireUser } from "@/lib/http";
import { listingImageUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

/**
 * The seller's private view of bidding on one of their cars. Only the listing's owner gets this;
 * bidder phone numbers appear only where that bidder agreed to share them for this bid.
 */
export const GET = handle(async (_req: Request, ctx: { params: Promise<{ listingId: string }> }) => {
  const listingId = objectId((await ctx.params).listingId, "car");
  const user = await requireUser();
  await connectToDatabase();
  const listing = await Listing.findById(listingId).select("title slug price images status sellerId saleType").lean();
  // Same answer for "not yours" and "doesn't exist", so listing ids can't be probed.
  if (!listing || String(listing.sellerId) !== user.id) throw new ApiError("Car not found.", 404);

  const latest = await Auction.findOne({ listingId }).sort({ createdAt: -1 }).select("_id").lean();
  const base = {
    listing: { _id: String(listing._id), title: listing.title, slug: listing.slug, price: listing.price, status: listing.status, saleType: listing.saleType, image: listingImageUrl(listing._id, listing.images?.[0]) },
  };
  if (!latest) return NextResponse.json({ ...base, auction: null }, { headers: noStore });

  await syncAuction(latest._id);
  const a = await Auction.findById(latest._id).select("+reservePrice").lean();
  if (!a) return NextResponse.json({ ...base, auction: null }, { headers: noStore });

  const [bids, offers, events] = await Promise.all([
    Bid.find({ auctionId: a._id }).sort({ amount: -1 }).select("+contactPhone bidderId bidderLabel amount status contactConsent createdAt extendedAuction").lean(),
    AuctionOffer.find({ auctionId: a._id }).sort({ createdAt: -1 }).limit(100).lean(),
    AuctionEvent.find({ auctionId: a._id }).sort({ createdAt: -1 }).limit(60).select("type data actorRole createdAt").lean(),
  ]);
  const bidderIds = [...new Set([...bids.map((b) => String(b.bidderId)), ...offers.map((o) => String(o.buyerId))])];
  const [users, verifications, bidCounts] = await Promise.all([
    User.find({ _id: { $in: bidderIds } }).select("name createdAt city").lean(),
    BidderVerification.find({ userId: { $in: bidderIds } }).select("userId status expiresAt documentType").lean(),
    Bid.aggregate<{ _id: unknown; count: number; auctions: unknown[] }>([
      { $match: { bidderId: { $in: bids.map((b) => b.bidderId) } } },
      { $group: { _id: "$bidderId", count: { $sum: 1 }, auctions: { $addToSet: "$auctionId" } } },
    ]),
  ]);
  const userById = new Map(users.map((u) => [String(u._id), u]));
  const verById = new Map(verifications.map((v) => [String(v.userId), v]));
  const countById = new Map(bidCounts.map((c) => [String(c._id), c]));
  const labelById = new Map<string, string>();
  for (const b of bids) labelById.set(String(b.bidderId), b.bidderLabel);

  // Consent is per bid: a phone shared on any of this bidder's bids here may be shown.
  const sharedPhone = new Map<string, string>();
  for (const b of bids) if (b.contactConsent && b.contactPhone) sharedPhone.set(String(b.bidderId), b.contactPhone);

  const now = new Date();
  const profile = (id: string) => {
    const u = userById.get(id);
    const v = verById.get(id);
    const c = countById.get(id);
    const consented = sharedPhone.has(id);
    return {
      label: labelById.get(id) || "Buyer",
      // A first name only, and only for bidders who chose to share their contact with this seller.
      name: consented && u?.name ? u.name.split(/\s+/)[0] : null,
      memberSince: u?.createdAt || null,
      city: u?.city || "",
      verified: v?.status === "APPROVED" && (!v.expiresAt || v.expiresAt > now),
      verificationType: v?.status === "APPROVED" ? v.documentType : null,
      totalBids: c?.count || 0,
      auctionsBidOn: c?.auctions.length || 0,
      phone: consented ? sharedPhone.get(id) : null,
    };
  };

  const pub = publicAuction(a, now);
  return NextResponse.json({
    ...base,
    auction: {
      ...pub,
      reservePrice: a.reservePrice ?? null,
      locked: a.bidCount > 0,
      result: a.result ? { ...a.result, winningBidId: a.result.winningBidId ? String(a.result.winningBidId) : null, winnerId: undefined } : null,
      sale: a.sale ? { amount: a.sale.amount, acceptedAt: a.sale.acceptedAt, dealRoomId: a.sale.dealRoomId ? String(a.sale.dealRoomId) : null, completedAt: a.sale.completedAt } : null,
      cancelReason: a.cancelReason,
    },
    bids: bids.map((b) => ({ id: String(b._id), amount: b.amount, status: b.status, at: b.createdAt, extended: b.extendedAuction, bidder: profile(String(b.bidderId)), bidderKey: labelById.get(String(b.bidderId)) })),
    offers: offers.map((o) => ({
      id: String(o._id), kind: o.kind, fromRole: o.fromRole, amount: o.amount, message: o.message, status: o.status, expiresAt: o.expiresAt,
      createdAt: o.createdAt, inReplyToBidId: o.inReplyToBidId ? String(o.inReplyToBidId) : null, bidder: profile(String(o.buyerId)),
    })),
    events: events.map((e) => ({ type: e.type, actorRole: e.actorRole, at: e.createdAt, data: { amount: e.data.amount, bidderLabel: e.data.bidderLabel, to: e.data.to, reason: e.data.reason } })),
    serverTime: now.toISOString(),
  }, { headers: noStore });
});
