import { NextResponse } from "next/server";
import { respondToOffer } from "@/lib/auction/service";
import { ApiError, handle, noStore, objectId, readJson, requireSameOrigin, requireUser } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** `{ action: "accept" | "reject" | "withdraw" }`. Only the other party may accept or reject. */
export const POST = handle(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  requireSameOrigin(req);
  const offerId = objectId((await ctx.params).id, "offer");
  const user = await requireUser();
  await rateLimit(`offer-respond:${user.id}`, 20, 600);
  const body = await readJson(req);
  const action = body.action;
  if (action !== "accept" && action !== "reject" && action !== "withdraw") throw new ApiError("Choose accept, reject or withdraw.");
  const result = await respondToOffer(offerId, user.id, action);
  return NextResponse.json(result, { headers: noStore });
});
