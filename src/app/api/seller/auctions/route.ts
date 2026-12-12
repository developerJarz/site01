import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { Auction } from "@/lib/models/Auction";
import { AuctionOffer } from "@/lib/models/AuctionOffer";
import { Listing } from "@/lib/models/Listing";
import { publicAuction } from "@/lib/auction/rules";
import { syncAuction } from "@/lib/auction/service";
import { handle, noStore, requireUser } from "@/lib/http";
import { listingImageUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** The signed-in seller's auctions, newest first, with what needs their attention. */
export const GET = handle(async () => {
  const user = await requireUser();
  await connectToDatabase();
  const raw = await Auction.find({ sellerId: user.id }).sort({ createdAt: -1 }).limit(100).select("_id status endsAt startsAt").lean();
  const now = new Date();
  // Bring anything overdue up to date before showing it.
  await Promise.all(raw.filter((a) => (a.status === "ACTIVE" && a.endsAt <= now) || (a.status === "SCHEDULED" && a.startsAt <= now)).map((a) => syncAuction(a._id, now)));
  const auctions = await Auction.find({ sellerId: user.id }).sort({ createdAt: -1 }).limit(100).select("+reservePrice").lean();
  const [listings, pendingOffers] = await Promise.all([
    Listing.find({ _id: { $in: auctions.map((a) => a.listingId) } }).select("title slug price images status").lean(),
    AuctionOffer.aggregate<{ _id: unknown; count: number }>([
      { $match: { auctionId: { $in: auctions.map((a) => a._id) }, status: "PENDING", fromRole: "BUYER", expiresAt: { $gt: now } } },
      { $group: { _id: "$auctionId", count: { $sum: 1 } } },
    ]),
  ]);
  const byListing = new Map(listings.map((l) => [String(l._id), l]));
  const offersBy = new Map(pendingOffers.map((o) => [String(o._id), o.count]));
  const items = auctions.map((a) => {
    const l = byListing.get(String(a.listingId));
    const pendingBuyerOffers = offersBy.get(String(a._id)) || 0;
    return {
      auction: { ...publicAuction(a, now), reservePrice: a.reservePrice ?? null, result: a.result ? { outcome: a.result.outcome, amount: a.result.amount, decisionDueAt: a.result.decisionDueAt } : null, saleAmount: a.sale?.amount ?? null },
      listing: l ? { _id: String(l._id), title: l.title, slug: l.slug, price: l.price, status: l.status, image: listingImageUrl(l._id, l.images?.[0]) } : null,
      pendingBuyerOffers,
      needsDecision: a.status === "ENDED",
    };
  });
  const summary = {
    live: items.filter((i) => i.auction.status === "ACTIVE").length,
    scheduled: items.filter((i) => i.auction.status === "SCHEDULED" || i.auction.status === "DRAFT").length,
    needsDecision: items.filter((i) => i.needsDecision).length,
    pendingOffers: items.reduce((n, i) => n + i.pendingBuyerOffers, 0),
    totalBids: items.reduce((n, i) => n + i.auction.bidCount, 0),
    sold: items.filter((i) => i.auction.status === "SOLD").length,
  };
  return NextResponse.json({ items, summary, serverTime: now.toISOString() }, { headers: noStore });
});
