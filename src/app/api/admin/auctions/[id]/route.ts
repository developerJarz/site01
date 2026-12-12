import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { connectToDatabase } from "@/lib/db";
import { Auction } from "@/lib/models/Auction";
import { AuctionEvent } from "@/lib/models/AuctionEvent";
import { Bid } from "@/lib/models/Bid";
import { User } from "@/lib/models/User";
import { BidderVerification } from "@/lib/models/BidderVerification";
import { cancelAuction, endAuctionNow, pauseAuction, resumeAuction, syncAuction } from "@/lib/auction/service";
import { publicAuction } from "@/lib/auction/rules";
import { fraudSignals } from "@/lib/auction/fraud";
import { logActivity } from "@/lib/activity";
import { ApiError, handle, noStore, objectId, readJson, requireSameOrigin } from "@/lib/http";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Full staff view of one auction: every bid with its account, timeline and warning signs. */
export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const gate = await requireAdmin("auctions.manage");
  if (!gate.ok) return gate.response;
  const id = objectId((await ctx.params).id, "auction");
  await connectToDatabase();
  await syncAuction(id);
  const a = await Auction.findById(id).select("+reservePrice").lean();
  if (!a) throw new ApiError("Auction not found.", 404);
  const [bids, events] = await Promise.all([
    Bid.find({ auctionId: id }).sort({ createdAt: -1 }).select("+ipHash").lean(),
    AuctionEvent.find({ auctionId: id }).sort({ createdAt: -1 }).limit(100).lean(),
  ]);
  const ids = [...new Set(bids.map((b) => String(b.bidderId)))];
  const [users, vers] = await Promise.all([
    User.find({ _id: { $in: ids } }).select("name email createdAt status").lean(),
    BidderVerification.find({ userId: { $in: ids } }).select("userId status").lean(),
  ]);
  const uBy = new Map(users.map((u) => [String(u._id), u]));
  const vBy = new Map(vers.map((v) => [String(v.userId), v.status]));
  const now = new Date();
  return NextResponse.json({
    auction: { ...publicAuction(a, now), reservePrice: a.reservePrice ?? null, sellerId: String(a.sellerId), result: a.result, sale: a.sale, cancelReason: a.cancelReason },
    bids: bids.map((b) => {
      const u = uBy.get(String(b.bidderId));
      return { id: String(b._id), amount: b.amount, status: b.status, label: b.bidderLabel, at: b.createdAt, network: b.ipHash ? b.ipHash.slice(0, 6) : "", bidder: u ? { id: String(u._id), name: u.name, email: u.email, joinedAt: u.createdAt, status: u.status, verification: vBy.get(String(u._id)) || "NOT_SUBMITTED" } : null };
    }),
    events: events.map((e) => ({ type: e.type, actorRole: e.actorRole, at: e.createdAt, data: e.data })),
    signals: fraudSignals(bids.map((b) => ({ bidderId: String(b.bidderId), amount: b.amount, previousHighest: b.previousHighest, ipHash: b.ipHash, at: b.createdAt, bidderJoinedAt: uBy.get(String(b.bidderId))?.createdAt }))),
  }, { headers: noStore });
});

/** `{ action: "pause" | "resume" | "end_now" | "cancel", reason }` */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  requireSameOrigin(req);
  const gate = await requireAdmin("auctions.manage");
  if (!gate.ok) return gate.response;
  const id = objectId((await ctx.params).id, "auction");
  const body = await readJson(req);
  const reason = typeof body.reason === "string" ? body.reason.trim().slice(0, 300) : "";
  const actor = { id: (gate.session.user as { id?: string }).id || "", role: gate.role, isStaff: true };
  if (body.action !== "resume" && reason.length < 5) throw new ApiError("Record a reason (at least 5 characters).");
  if (body.action === "pause") await pauseAuction(id, actor, reason);
  else if (body.action === "resume") await resumeAuction(id, actor);
  else if (body.action === "end_now") await endAuctionNow(id, actor, reason);
  else if (body.action === "cancel") await cancelAuction(id, actor, reason);
  else throw new ApiError("Unknown action.");
  await logActivity(gate.session, { action: `auction.${body.action}`, summary: `Auction ${String(body.action).replace("_", " ")}${reason ? `: ${reason}` : ""}`, targetId: id }, req);
  return NextResponse.json({ ok: true }, { headers: noStore });
});
