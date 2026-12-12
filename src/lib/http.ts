import "server-only";
import { NextResponse } from "next/server";
import { getServerSession, type Session } from "next-auth";
import { isValidObjectId } from "mongoose";
import { authOptions } from "./auth";
import { AuctionRuleError } from "./auction/rules";
import { VerificationInputError } from "./identity/rules";
import { IdentityKeyError } from "./identity/crypto";
import { ImageUploadError } from "./image-upload";
import { ApiError, clientIp } from "./api-error";

export { ApiError, clientIp };

export interface SessionUser {
  id: string;
  role: string;
  name: string;
  email: string;
  session: Session;
}

/** The signed-in user from the server-side session. Request bodies never decide who the user is. */
export async function requireUser(message = "Sign in to continue."): Promise<SessionUser> {
  const session = await getServerSession(authOptions);
  const user = session?.user as { id?: string; role?: string; name?: string; email?: string } | undefined;
  if (!session || !user?.id || !isValidObjectId(user.id)) throw new ApiError(message, 401, "UNAUTHENTICATED");
  return { id: user.id, role: user.role || "", name: user.name || "", email: user.email || "", session };
}

export async function optionalUser(): Promise<SessionUser | null> {
  try {
    return await requireUser();
  } catch {
    return null;
  }
}

/** Blocks cross-site form posts and fetches for state-changing requests. */
export function requireSameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if ((origin && origin !== new URL(req.url).origin) || req.headers.get("sec-fetch-site") === "cross-site") {
    throw new ApiError("This request must come from CarHat.", 403, "CROSS_ORIGIN");
  }
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new ApiError("Send the request as JSON.", 400);
  return body as Record<string, unknown>;
}

export function objectId(value: unknown, what = "record"): string {
  if (typeof value !== "string" || !isValidObjectId(value) || !/^[a-f0-9]{24}$/i.test(value)) throw new ApiError(`Unknown ${what}.`, 404);
  return value;
}

/** A client-generated key for safely retrying a submission. */
export function idempotencyKey(req: Request, body?: Record<string, unknown>): string {
  const raw = req.headers.get("idempotency-key") || (typeof body?.idempotencyKey === "string" ? body.idempotencyKey : "");
  if (!/^[A-Za-z0-9_-]{16,80}$/.test(raw)) throw new ApiError("Missing request key. Reload the page and try again.", 400, "IDEMPOTENCY_KEY");
  return raw;
}


/** Wraps a route handler: known errors become JSON with their status; anything else is a 500 with no internals. */
export function handle<A extends unknown[]>(fn: (...args: A) => Promise<Response>) {
  return async (...args: A): Promise<Response> => {
    try {
      return await fn(...args);
    } catch (error) {
      if (error instanceof ApiError) {
        return NextResponse.json({ error: error.message, code: error.code, ...error.extra }, { status: error.status });
      }
      if (error instanceof AuctionRuleError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
      if (error instanceof VerificationInputError || error instanceof ImageUploadError) {
        return NextResponse.json({ error: error.message }, { status: error.status });
      }
      if (error instanceof IdentityKeyError) {
        console.error(error.message);
        return NextResponse.json({ error: "Identity verification is temporarily unavailable." }, { status: 503 });
      }
      console.error("Unhandled API error:", error);
      return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
    }
  };
}

export const noStore = { "Cache-Control": "private, no-store" };
