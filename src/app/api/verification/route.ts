import { NextResponse } from "next/server";
import { getOwnVerification, submitVerification } from "@/lib/identity/service";
import { handle, noStore, readJson, requireSameOrigin, requireUser } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** The signed-in user's own verification status. Never includes images or the full document number. */
export const GET = handle(async () => {
  const user = await requireUser();
  return NextResponse.json({ verification: await getOwnVerification(user.id) }, { headers: noStore });
});

/** Submit (or resubmit) an application using documents uploaded through /api/verification/documents. */
export const POST = handle(async (req: Request) => {
  requireSameOrigin(req);
  const user = await requireUser("Sign in to verify your identity.");
  await rateLimit(`verification-submit:${user.id}`, 5, 24 * 3600);
  const body = await readJson(req);
  const verification = await submitVerification(user.id, body, req);
  return NextResponse.json({ verification }, { status: 201, headers: noStore });
});
