import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { sweepAuctions } from "@/lib/auction/service";
import { sweepVerifications } from "@/lib/identity/service";
import { handle, ApiError } from "@/lib/http";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

function authorised(req: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret) return false;
  const given = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * Lifecycle sweep, run every minute by the Netlify scheduled function (netlify/functions/auction-sweep.mts):
 * starts and closes auctions, expires seller decisions and offers, expires verifications and deletes
 * identity documents past their retention date. Every step is idempotent.
 */
export const GET = handle(async (req: Request) => {
  if (!authorised(req)) throw new ApiError("Not found.", 404);
  const now = new Date();
  const [auctions, verifications] = await Promise.all([sweepAuctions(now), sweepVerifications(now)]);
  return NextResponse.json({ ok: true, at: now.toISOString(), auctions, verifications });
});
