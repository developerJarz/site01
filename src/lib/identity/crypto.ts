/**
 * Field-level protection for identity document numbers and dates of birth.
 *
 * - `sealField` / `openField`: AES-256-GCM with a random 96-bit IV per value. The stored string is
 *   `v1.<iv>.<tag>.<ciphertext>` (base64url), so the key can be rotated later by bumping the version.
 * - `blindIndex`: keyed HMAC-SHA256 of the normalised number, used to find the same document on two
 *   accounts without ever storing or comparing the number itself.
 *
 * Keys come from IDENTITY_ENCRYPTION_KEY and IDENTITY_HASH_KEY (32 random bytes each, base64).
 * Nothing falls back to a built-in key: without them, identity submissions are refused.
 */
import { createCipheriv, createDecipheriv, createHmac, randomBytes } from "node:crypto";

export class IdentityKeyError extends Error {}

function readKey(name: "IDENTITY_ENCRYPTION_KEY" | "IDENTITY_HASH_KEY", env: Record<string, string | undefined>) {
  const raw = (env[name] || "").trim();
  if (!raw) throw new IdentityKeyError(`${name} is not set; identity verification is disabled until it is.`);
  const key = Buffer.from(raw, "base64");
  if (key.length !== 32) throw new IdentityKeyError(`${name} must be 32 bytes encoded as base64.`);
  return key;
}

const b64 = (b: Buffer) => b.toString("base64url");

export function sealField(plain: string, env: Record<string, string | undefined> = process.env): string {
  const key = readKey("IDENTITY_ENCRYPTION_KEY", env);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const data = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `v1.${b64(iv)}.${b64(cipher.getAuthTag())}.${b64(data)}`;
}

export function openField(sealed: string, env: Record<string, string | undefined> = process.env): string {
  const [version, iv, tag, data] = sealed.split(".");
  if (version !== "v1" || !iv || !tag || !data) throw new Error("Unrecognised sealed value.");
  const key = readKey("IDENTITY_ENCRYPTION_KEY", env);
  const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
  decipher.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([decipher.update(Buffer.from(data, "base64url")), decipher.final()]).toString("utf8");
}

export function normaliseDocumentNumber(value: string) {
  return value.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase();
}

export function blindIndex(kind: string, value: string, env: Record<string, string | undefined> = process.env): string {
  const key = readKey("IDENTITY_HASH_KEY", env);
  return createHmac("sha256", key).update(`${kind}:${normaliseDocumentNumber(value)}`).digest("hex");
}

/** Last four characters only, for staff lists and the applicant's own page. */
export function lastFour(value: string) {
  const n = normaliseDocumentNumber(value);
  return n.slice(-4);
}

export function maskDocumentNumber(last4: string) {
  return last4 ? `•••• ${last4}` : "••••";
}

/** One-way, salted hash for IP addresses kept for fraud checks. */
export function hashIp(ip: string, env: Record<string, string | undefined> = process.env) {
  if (!ip) return "";
  const salt = (env.IDENTITY_HASH_KEY || env.NEXTAUTH_SECRET || "").trim();
  return createHmac("sha256", salt || "carhat-ip").update(`ip:${ip}`).digest("hex").slice(0, 32);
}
