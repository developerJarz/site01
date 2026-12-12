import "server-only";
import { createHash, randomUUID } from "node:crypto";
import type { UploadApiResponse } from "cloudinary";
import { getCloudinaryClient } from "../cloudinary/client";
import { optimiseOrDefer } from "../image-processing";
import { ApiError } from "../api-error";
import { DOCUMENT_MIME_TYPES, MAX_DOCUMENT_BYTES, sniffImageType } from "./rules";

/**
 * Identity document images live only in Cloudinary "authenticated" storage under carhat/identity/.
 * There is no local or public fallback: if private storage is unavailable, the upload fails.
 */

export interface StoredDocument {
  publicId: string;
  format: string;
  mimeType: string;
  bytes: number;
  sha256: string;
}

export async function storeIdentityImage(file: File, userId: string): Promise<StoredDocument> {
  if (!DOCUMENT_MIME_TYPES.includes(file.type)) throw new ApiError("Upload a JPG, PNG or WebP photo.", 415);
  if (!file.size || file.size > MAX_DOCUMENT_BYTES) throw new ApiError("Each photo must be smaller than 8 MB.", 413);
  const original = Buffer.from(await file.arrayBuffer());
  const sniffed = sniffImageType(original);
  if (!sniffed || !DOCUMENT_MIME_TYPES.includes(sniffed)) throw new ApiError("That file isn't a valid image.", 415);
  const sha256 = createHash("sha256").update(original).digest("hex");

  // Re-encoding drops EXIF data such as the GPS position where the photo was taken.
  const processed = await optimiseOrDefer(original, "document");
  const client = getCloudinaryClient();
  const publicId = `carhat/identity/${userId}/${randomUUID()}`;
  const result = await new Promise<UploadApiResponse>((resolve, reject) => {
    const stream = client.uploader.upload_stream(
      {
        public_id: publicId,
        resource_type: "image",
        type: "authenticated",
        overwrite: false,
        tags: ["carhat", "identity"],
        timeout: 60_000,
        ...(processed ? {} : { format: "webp", transformation: [{ width: 2400, height: 2400, crop: "limit", quality: "auto:good", flags: "strip_profile" }] }),
      },
      (error, res) => (error || !res ? reject(error || new Error("No upload result")) : resolve(res))
    );
    stream.on("error", reject);
    stream.end(processed ?? original);
  }).catch((error) => {
    console.error("Identity document upload failed:", error instanceof Error ? error.message : error);
    throw new ApiError("Secure document storage is unavailable. Please try again later.", 502);
  });

  return { publicId: result.public_id, format: result.format || "webp", mimeType: `image/${result.format || "webp"}`, bytes: result.bytes, sha256 };
}

/**
 * Fetches a stored document through a signed download link that is valid for 60 seconds and never
 * leaves the server. The caller must already have checked permission and written the audit entry.
 */
export async function fetchIdentityImage(publicId: string, format: string): Promise<Response> {
  const client = getCloudinaryClient();
  const url = client.utils.private_download_url(publicId, format, {
    resource_type: "image",
    type: "authenticated",
    expires_at: Math.floor(Date.now() / 1000) + 60,
  });
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok || !res.body) throw new ApiError("Couldn't load the document from secure storage.", 502);
  return res;
}

export async function destroyIdentityImage(publicId: string) {
  const client = getCloudinaryClient();
  const res = await client.uploader.destroy(publicId, { resource_type: "image", type: "authenticated", invalidate: true });
  if (res?.result !== "ok" && res?.result !== "not found") throw new Error(`Cloudinary delete failed: ${res?.result}`);
}
