import { NextResponse } from "next/server";
import { uploadIdentityDocument } from "@/lib/identity/service";
import { DOCUMENT_SIDES, MAX_DOCUMENT_BYTES, type DocumentSide } from "@/lib/identity/rules";
import { ApiError, handle, noStore, requireSameOrigin, requireUser } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Uploads one identity document photo (multipart: `file`, `side` = FRONT | BACK | SELFIE) to private
 * storage. Returns only an id; the image is never given a public URL.
 */
export const POST = handle(async (req: Request) => {
  requireSameOrigin(req);
  const user = await requireUser("Sign in to upload documents.");
  await rateLimit(`verification-upload:${user.id}`, 20, 3600);
  if (Number(req.headers.get("content-length")) > MAX_DOCUMENT_BYTES + 256 * 1024) throw new ApiError("Each photo must be smaller than 8 MB.", 413);
  const form = await req.formData().catch(() => {
    throw new ApiError("Invalid upload.");
  });
  const side = form.get("side");
  const file = form.get("file");
  if (typeof side !== "string" || !(DOCUMENT_SIDES as readonly string[]).includes(side)) throw new ApiError("Say which side of the document this is.");
  if (!(file instanceof File)) throw new ApiError("Choose a photo to upload.");
  const doc = await uploadIdentityDocument(user.id, side as DocumentSide, file);
  return NextResponse.json(doc, { status: 201, headers: noStore });
});
