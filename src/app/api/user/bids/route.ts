import { NextResponse } from "next/server";
import { Types } from "mongoose";
import { connectToDatabase } from "@/lib/db";
import { Auction } from "@/lib/models/Auction";
import { AuctionOffer } from "@/lib/models/AuctionOffer";
import { Bid } from "@/lib/models/Bid";
import { Listing } from "@/lib/models/Listing";
import { publicAuction } from "@/lib/auction/rules";
import { syncAuction } from "@/lib/auction/service";
import { getOwnVerification } from "@/lib/identity/service";
import { handle, noStore, requireUser } from "@/lib/http";
import { listingImageUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

/**
 * The signed-in buyer's bidding activity, one entry per car: their best bid, where they stand,
 * counteroffers waiting for them, and the deal room once a sale is agreed.
 */
export const GET = handle(async () => {
  const user = await requireUser();
  await connectToDatabase();
  const me = new Types.ObjectId(user.id);
  const [bestBids, offers] = await Promise.all([
    Bid.aggregate<{ _id: Types.ObjectId; amount: number; count: number; lastAt: Date; label: string; statuses: string[] }>([
      { $match: { bidderId: me } },
      { $sort: { amount: -1 } },
      { $group: { _id: "$auctionId", amount: { $first: "$amount" }, count: { $sum: 1 }, lastAt: { $max: "$createdAt" }, label: { $first: "$bidderLabel" }, statuses: { $addToSet: "$status" } } },
      { $sort: { lastAt: -1 } },
      { $limit: 100 },
    ]),
    AuctionOffer.find({ buyerId: me }).sort({ createdAt: -1 }).limit(200).lean(),
  ]);
  const auctionIds = [...new Set([...bestBids.map((b) => String(b._id)), ...offers.map((o) => String(o.auctionId))])];
  const now = new Date();
  const rawAuctions = await Auction.find({ _id: { $in: auctionIds } }).select("_id status endsAt startsAt").lean();
  await Promise.all(rawAuctions.filter((a) => (a.status === "ACTIVE" && a.endsAt <= now) || (a.status === "SCHEDULED" && a.startsAt <= now)).map((a) => syncAuction(a._id, now)));
  const auctions = await Auction.find({ _id: { $in: auctionIds } }).select("+reservePrice").lean();
  const listings = await Listing.find({ _id: { $in: auctions.map((a) => a.listingId) } }).select("title slug price images location").lean();
  const lById = new Map(listings.map((l) => [String(l._id), l]));
  const bidBy = new Map(bestBids.map((b) => [String(b._id), b]));

  const items = auctions.map((a) => {
    const best = bidBy.get(String(a._id));
    const l = lById.get(String(a.listingId));
    const leading = !!a.highestBidderId && String(a.highestBidderId) === user.id;
    const boughtIt = a.sale?.buyerId && String(a.sale.buyerId) === user.id;
    let standing: string;
    if (a.status === "CANCELLED") standing = "CANCELLED";
    else if (boughtIt) standing = a.status === "SOLD" ? "PURCHASED" : "SALE_AGREED";
    else if (["ACTIVE", "SCHEDULED", "PAUSED"].includes(a.status)) standing = best ? (leading ? "LEADING" : "OUTBID") : "OFFER_ONLY";
    else if (a.status === "ENDED") standing = leading ? "AWAITING_SELLER" : "LOST";
    else standing = leading && a.status === "UNSOLD" ? "NOT_ACCEPTED" : "LOST";
    const myOffers = offers.filter((o) => String(o.auctionId) === String(a._id));
    return {
      auction: publicAuction(a, now),
      listing: l ? { _id: String(l._id), title: l.title, slug: l.slug, price: l.price, location: l.location, image: listingImageUrl(l._id, l.images?.[0]) } : null,
      myBest: best ? { amount: best.amount, count: best.count, lastAt: best.lastAt, label: best.label } : null,
      standing,
      dealRoomId: boughtIt && a.sale?.dealRoomId ? String(a.sale.dealRoomId) : null,
      counterOffers: myOffers.filter((o) => o.fromRole === "SELLER").map((o) => ({ id: String(o._id), amount: o.amount, message: o.message, status: o.status === "PENDING" && o.expiresAt <= now ? "EXPIRED" : o.status, expiresAt: o.expiresAt, createdAt: o.createdAt })),
      myOffers: myOffers.filter((o) => o.fromRole === "BUYER").map((o) => ({ id: String(o._id), amount: o.amount, status: o.status === "PENDING" && o.expiresAt <= now ? "EXPIRED" : o.status, expiresAt: o.expiresAt, createdAt: o.createdAt })),
    };
  }).sort((x, y) => {
    const rank = (i: typeof x) => (i.counterOffers.some((c) => c.status === "PENDING") ? 0 : i.standing === "OUTBID" ? 1 : i.standing === "LEADING" ? 2 : 3);
    return rank(x) - rank(y) || new Date(y.auction.endsAt).getTime() - new Date(x.auction.endsAt).getTime();
  });

  const summary = {
    leading: items.filter((i) => i.standing === "LEADING").length,
    outbid: items.filter((i) => i.standing === "OUTBID").length,
    awaitingSeller: items.filter((i) => i.standing === "AWAITING_SELLER").length,
    counterOffers: items.reduce((n, i) => n + i.counterOffers.filter((c) => c.status === "PENDING").length, 0),
    won: items.filter((i) => i.standing === "SALE_AGREED" || i.standing === "PURCHASED").length,
  };
  return NextResponse.json({ items, summary, verification: await getOwnVerification(user.id), serverTime: now.toISOString() }, { headers: noStore });
});
