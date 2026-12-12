import { NextResponse } from "next/server";
import { acceptWinningBid, declineResult } from "@/lib/auction/service";
import { ApiError, handle, noStore, objectId, readJson, requireSameOrigin, requireUser } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** Seller decision after bidding closes: `{ action: "accept" }` starts the sale, `{ action: "decline" }` ends it unsold. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  requireSameOrigin(req);
  const id = objectId((await ctx.params).id, "auction");
  const user = await requireUser();
  await rateLimit(`auction-result:${user.id}`, 10, 600);
  const body = await readJson(req);
  if (body.action === "accept") return NextResponse.json(await acceptWinningBid(id, user.id), { headers: noStore });
  if (body.action === "decline") {
    await declineResult(id, user.id);
    return NextResponse.json({ ok: true }, { headers: noStore });
  }
  throw new ApiError("Choose accept or decline.");
});
