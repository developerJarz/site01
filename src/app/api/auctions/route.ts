import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { Auction } from "@/lib/models/Auction";
import { Listing } from "@/lib/models/Listing";
import { createAuction } from "@/lib/auction/service";
import { actorFor } from "@/lib/auction/views";
import { publicAuction, effectiveStatus } from "@/lib/auction/rules";
import { handle, objectId, readJson, requireSameOrigin, requireUser } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { listingImageUrl } from "@/lib/utils";

export const dynamic = "force-dynamic";

const TABS = {
  live: { status: { $in: ["ACTIVE", "SCHEDULED"] } },
  upcoming: { status: "SCHEDULED" },
  ended: { status: { $in: ["ENDED", "PENDING_SALE", "SOLD", "UNSOLD"] } },
} as const;

/** Public list of auctions on approved cars. */
export const GET = handle(async (req: Request) => {
  const url = new URL(req.url);
  const tab = (url.searchParams.get("status") || "live") as keyof typeof TABS;
  const filter = TABS[tab] || TABS.live;
  const limit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 24, 1), 60);
  await connectToDatabase();
  const now = new Date();
  const auctions = await Auction.find(filter).select("+reservePrice").sort(tab === "ended" ? { endsAt: -1 } : { endsAt: 1 }).limit(limit * 2).lean();
  const listings = await Listing.find({ _id: { $in: auctions.map((a) => a.listingId) }, status: { $in: ["active", "sold"] } })
    .select("title slug price make model year mileage fuelType transmission condition location images paperVerified").lean();
  const byId = new Map(listings.map((l) => [String(l._id), l]));
  const items = auctions
    .filter((a) => byId.has(String(a.listingId)))
    .filter((a) => tab !== "live" || effectiveStatus(a, now) === "ACTIVE" || effectiveStatus(a, now) === "SCHEDULED")
    .slice(0, limit)
    .map((a) => {
      const l = byId.get(String(a.listingId))!;
      return {
        auction: publicAuction(a, now),
        listing: { _id: String(l._id), title: l.title, slug: l.slug, price: l.price, year: l.year, mileage: l.mileage, fuelType: l.fuelType, transmission: l.transmission, location: l.location, paperVerified: l.paperVerified, image: listingImageUrl(l._id, l.images?.[0]) },
      };
    });
  return NextResponse.json({ items, serverTime: now.toISOString() }, { headers: { "Cache-Control": "public, max-age=10, s-maxage=10" } });
});

/** Seller (or staff) turns on bidding for a listing. */
export const POST = handle(async (req: Request) => {
  requireSameOrigin(req);
  const user = await requireUser("Sign in to set up bidding.");
  await rateLimit(`auction-create:${user.id}`, 10, 3600);
  const body = await readJson(req);
  const listingId = objectId(body.listingId, "car");
  const auction = await createAuction(listingId, await actorFor(user), body);
  return NextResponse.json({ auctionId: String(auction._id), status: auction.status }, { status: 201 });
});
