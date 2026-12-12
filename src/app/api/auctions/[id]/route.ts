import { NextResponse } from "next/server";
import { liveAuctionView, actorFor } from "@/lib/auction/views";
import { cancelAuction, updateAuctionConfig } from "@/lib/auction/service";
import { ApiError, handle, noStore, objectId, optionalUser, readJson, requireSameOrigin, requireUser } from "@/lib/http";
import { publicAuction } from "@/lib/auction/rules";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

/**
 * Live state of one auction, polled by the bidding panel. Pass `?v=<version>`: when nothing has
 * changed the response is a tiny `{ changed: false }`.
 */
export const GET = handle(async (req: Request, ctx: Ctx) => {
  const id = objectId((await ctx.params).id, "auction");
  const viewer = await optionalUser();
  const view = await liveAuctionView(id, viewer);
  if (!view) throw new ApiError("Auction not found.", 404);
  const known = new URL(req.url).searchParams.get("v");
  if (known !== null && Number(known) === view.auction.version && !viewer) {
    return NextResponse.json({ changed: false, serverTime: view.serverTime }, { headers: noStore });
  }
  return NextResponse.json({ changed: true, ...view }, { headers: noStore });
});

/** Seller: change settings (only before the first bid) or cancel (only before the first bid). */
export const PATCH = handle(async (req: Request, ctx: Ctx) => {
  requireSameOrigin(req);
  const id = objectId((await ctx.params).id, "auction");
  const user = await requireUser();
  const body = await readJson(req);
  const actor = await actorFor(user);
  if (body.action === "cancel") {
    await cancelAuction(id, { ...actor, isStaff: false }, typeof body.reason === "string" ? body.reason : "Cancelled by the seller");
    return NextResponse.json({ ok: true });
  }
  const updated = await updateAuctionConfig(id, { ...actor, isStaff: false }, body.config ?? body);
  return NextResponse.json({ auction: updated ? publicAuction(updated, new Date()) : null });
});
