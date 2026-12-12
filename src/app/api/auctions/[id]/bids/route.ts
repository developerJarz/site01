import { NextResponse } from "next/server";
import { placeBid } from "@/lib/auction/service";
import { publicBids } from "@/lib/auction/views";
import { connectToDatabase } from "@/lib/db";
import { clientIp, handle, idempotencyKey, noStore, objectId, readJson, requireSameOrigin, requireUser } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/** Public bid history for one auction. */
export const GET = handle(async (_req: Request, ctx: Ctx) => {
  const id = objectId((await ctx.params).id, "auction");
  await connectToDatabase();
  return NextResponse.json({ bids: await publicBids(id, 100) }, { headers: noStore });
});

/**
 * Places a bid. The amount is checked on the server against the current auction state inside a
 * transaction; the bidder comes only from the session. Send an `Idempotency-Key` header so a
 * retried request returns the original bid instead of placing a second one.
 */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  requireSameOrigin(req);
  const id = objectId((await ctx.params).id, "auction");
  const user = await requireUser("Sign in to bid.");
  const body = await readJson(req);
  const key = idempotencyKey(req, body);
  await rateLimit(`bid:${user.id}`, 12, 60);
  await rateLimit(`bid-auction:${user.id}:${id}`, 30, 3600);
  const result = await placeBid({
    auctionId: id,
    userId: user.id,
    amount: body.amount,
    idempotencyKey: key,
    contactConsent: body.contactConsent === true,
    ip: clientIp(req),
  });
  return NextResponse.json(
    { bid: { id: String(result.bid._id), amount: result.bid.amount, label: result.bid.bidderLabel, at: result.bid.createdAt }, replayed: result.replayed, extended: result.extended },
    { status: result.replayed ? 200 : 201, headers: noStore }
  );
});
