import { NextResponse } from "next/server";
import { makeCounterOffer, makeDirectOffer } from "@/lib/auction/service";
import { ApiError, handle, idempotencyKey, noStore, objectId, readJson, requireSameOrigin, requireUser } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * `{ kind: "direct", amount, message }` — a buyer's direct offer.
 * `{ kind: "counter", bidId | offerId, amount, message }` — the seller's counteroffer.
 */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  requireSameOrigin(req);
  const auctionId = objectId((await ctx.params).id, "auction");
  const user = await requireUser("Sign in to make an offer.");
  const body = await readJson(req);
  const key = idempotencyKey(req, body);
  await rateLimit(`offer:${user.id}`, 10, 600);
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (body.kind === "direct") {
    const offer = await makeDirectOffer({ auctionId, buyerId: user.id, amount: body.amount, message, idempotencyKey: key });
    return NextResponse.json({ offer: { id: String(offer?._id), amount: offer?.amount, status: offer?.status, expiresAt: offer?.expiresAt } }, { status: 201, headers: noStore });
  }
  if (body.kind === "counter") {
    const offer = await makeCounterOffer({
      sellerId: user.id,
      auctionId,
      bidId: body.bidId ? objectId(body.bidId, "bid") : undefined,
      offerId: body.offerId ? objectId(body.offerId, "offer") : undefined,
      amount: body.amount,
      message,
      idempotencyKey: key,
    });
    return NextResponse.json({ offer: { id: String(offer?._id), amount: offer?.amount, status: offer?.status, expiresAt: offer?.expiresAt } }, { status: 201, headers: noStore });
  }
  throw new ApiError("Choose a direct offer or a counteroffer.");
});
