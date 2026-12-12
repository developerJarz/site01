import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { connectToDatabase } from "@/lib/db";
import { Auction } from "@/lib/models/Auction";
import { Bid } from "@/lib/models/Bid";
import { Listing } from "@/lib/models/Listing";
import { User } from "@/lib/models/User";
import { AUCTION_STATUSES, publicAuction } from "@/lib/auction/rules";
import { fraudSignals } from "@/lib/auction/fraud";
import { noStore } from "@/lib/http";
import { listingImageUrl, escapeRegex } from "@/lib/utils";

export const dynamic = "force-dynamic";

/** Staff overview of all auctions with fraud warning signs. */
export async function GET(req: Request) {
  const gate = await requireAdmin("auctions.manage");
  if (!gate.ok) return gate.response;
  try {
    const url = new URL(req.url);
    const status = url.searchParams.get("status") || "ACTIVE";
    const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
    await connectToDatabase();
    const filter: Record<string, unknown> = {};
    if ((AUCTION_STATUSES as readonly string[]).includes(status)) filter.status = status;
    if (q) {
      const listings = await Listing.find({ title: new RegExp(escapeRegex(q), "i") }).select("_id").limit(100).lean();
      filter.listingId = { $in: listings.map((l) => l._id) };
    }
    const now = new Date();
    const [auctions, grouped] = await Promise.all([
      Auction.find(filter).sort(status === "ACTIVE" ? { endsAt: 1 } : { updatedAt: -1 }).limit(100).select("+reservePrice").lean(),
      Auction.aggregate<{ _id: string; n: number; value: number }>([{ $group: { _id: "$status", n: { $sum: 1 }, value: { $sum: "$currentHighestBid" } } }]),
    ]);
    const ids = auctions.map((a) => a._id);
    const [listings, sellers, bids] = await Promise.all([
      Listing.find({ _id: { $in: auctions.map((a) => a.listingId) } }).select("title slug price images").lean(),
      User.find({ _id: { $in: auctions.map((a) => a.sellerId) } }).select("name email").lean(),
      Bid.find({ auctionId: { $in: ids } }).select("+ipHash auctionId bidderId amount previousHighest createdAt").lean(),
    ]);
    const bidders = await User.find({ _id: { $in: [...new Set(bids.map((b) => String(b.bidderId)))] } }).select("createdAt").lean();
    const joined = new Map(bidders.map((u) => [String(u._id), u.createdAt]));
    const lBy = new Map(listings.map((l) => [String(l._id), l]));
    const sBy = new Map(sellers.map((s) => [String(s._id), s]));
    const counts = Object.fromEntries(AUCTION_STATUSES.map((s) => [s, 0])) as Record<string, number>;
    let liveValue = 0;
    for (const g of grouped) {
      counts[g._id] = g.n;
      if (g._id === "ACTIVE") liveValue = g.value;
    }
    const items = auctions.map((a) => {
      const l = lBy.get(String(a.listingId));
      const s = sBy.get(String(a.sellerId));
      const own = bids.filter((b) => String(b.auctionId) === String(a._id));
      return {
        auction: { ...publicAuction(a, now), reservePrice: a.reservePrice ?? null, cancelReason: a.cancelReason, result: a.result ? { outcome: a.result.outcome, amount: a.result.amount } : null },
        listing: l ? { _id: String(l._id), title: l.title, slug: l.slug, price: l.price, image: listingImageUrl(l._id, l.images?.[0]) } : null,
        seller: s ? { _id: String(s._id), name: s.name, email: s.email } : null,
        signals: fraudSignals(own.map((b) => ({ bidderId: String(b.bidderId), amount: b.amount, previousHighest: b.previousHighest, ipHash: b.ipHash, at: b.createdAt, bidderJoinedAt: joined.get(String(b.bidderId)) }))),
      };
    });
    return NextResponse.json({ items, counts, liveValue, serverTime: now.toISOString() }, { headers: noStore });
  } catch (error) {
    console.error("Admin auctions failed:", error);
    return NextResponse.json({ error: "Couldn't load auctions." }, { status: 500 });
  }
}
