import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  parseVerificationSubmission, canStaffMove, normaliseBdPhone, approvalExpiry, sniffImageType, CONSENT_VERSION, SUBMITTABLE_FROM, VerificationInputError,
} from "../src/lib/identity/rules.ts";
import { sealField, openField, blindIndex, lastFour, IdentityKeyError } from "../src/lib/identity/crypto.ts";

const now = new Date("2026-11-25T12:00:00Z");
const env = { IDENTITY_ENCRYPTION_KEY: randomBytes(32).toString("base64"), IDENTITY_HASH_KEY: randomBytes(32).toString("base64") };
const ids = { FRONT: "507f1f77bcf86cd799439011", BACK: "507f1f77bcf86cd799439012" };
const nid = {
  documentType: "NID", documentNumber: "199 012 3456", fullName: "  Rahim   Uddin ", dateOfBirth: "1990-05-01", phone: "+8801712345678",
  documentIds: ids, consent: true, consentVersion: CONSENT_VERSION,
};

test("a valid NID submission is normalised", () => {
  const v = parseVerificationSubmission(nid, now);
  assert.equal(v.documentNumber, "1990123456");
  assert.equal(v.fullName, "Rahim Uddin");
  assert.equal(v.phone, "01712345678");
  assert.equal(v.licenceExpiry, null);
  assert.equal(v.shareContactWithSellers, false, "contact sharing is opt-in");
});

test("a driving licence needs a future expiry date", () => {
  const dl = { ...nid, documentType: "DRIVING_LICENCE", documentNumber: "DK0123456L00001", licenceExpiry: "2029-01-01" };
  assert.equal(parseVerificationSubmission(dl, now).licenceExpiry.toISOString().slice(0, 10), "2029-01-01");
  assert.throws(() => parseVerificationSubmission({ ...dl, licenceExpiry: "2025-01-01" }, now), /expired/);
  assert.throws(() => parseVerificationSubmission({ ...dl, licenceExpiry: undefined }, now), VerificationInputError);
});

test("bad submissions are refused before anything is stored", () => {
  const bad = [
    { ...nid, documentType: "PASSPORT" },
    { ...nid, documentNumber: "12345" },
    { ...nid, documentNumber: { $ne: "" } },
    { ...nid, dateOfBirth: "2012-01-01" },
    { ...nid, phone: "12345" },
    { ...nid, documentIds: { FRONT: ids.FRONT } },
    { ...nid, documentIds: { FRONT: ids.FRONT, BACK: ids.FRONT } },
    { ...nid, documentIds: { FRONT: { $gt: "" }, BACK: ids.BACK } },
    { ...nid, consent: false },
    { ...nid, consentVersion: "old" },
    { ...nid, fullName: "A" },
  ];
  for (const body of bad) assert.throws(() => parseVerificationSubmission(body, now), VerificationInputError, JSON.stringify(body));
});

test("staff transitions: only real decisions are allowed", () => {
  assert.ok(canStaffMove("PENDING", "UNDER_REVIEW"));
  assert.ok(canStaffMove("UNDER_REVIEW", "APPROVED"));
  assert.ok(canStaffMove("UNDER_REVIEW", "RESUBMISSION_REQUIRED"));
  assert.ok(canStaffMove("APPROVED", "SUSPENDED"));
  assert.ok(canStaffMove("SUSPENDED", "APPROVED"));
  assert.equal(canStaffMove("REJECTED", "APPROVED"), false, "a rejected applicant must resubmit");
  assert.equal(canStaffMove("NOT_SUBMITTED", "APPROVED"), false);
  assert.equal(canStaffMove("EXPIRED", "APPROVED"), false);
  assert.ok(SUBMITTABLE_FROM.includes("REJECTED") && SUBMITTABLE_FROM.includes("RESUBMISSION_REQUIRED"));
  assert.equal(SUBMITTABLE_FROM.includes("APPROVED"), false);
});

test("document numbers are encrypted at rest, and the same number always gets the same blind index", () => {
  const sealed = sealField("1990123456", env);
  assert.equal(sealed.includes("1990123456"), false);
  assert.notEqual(sealField("1990123456", env), sealed, "random IV per value");
  assert.equal(openField(sealed, env), "1990123456");
  assert.equal(blindIndex("NID", "199 012 3456", env), blindIndex("NID", "1990123456", env));
  assert.notEqual(blindIndex("NID", "1990123456", env), blindIndex("DRIVING_LICENCE", "1990123456", env));
  assert.equal(lastFour("1990123456"), "3456");
  const tampered = sealed.slice(0, -2) + (sealed.endsWith("A") ? "BB" : "AA");
  assert.throws(() => openField(tampered, env));
  const otherKey = { ...env, IDENTITY_ENCRYPTION_KEY: randomBytes(32).toString("base64") };
  assert.throws(() => openField(sealed, otherKey), "a different key can't read it");
});

test("without keys, identity encryption refuses to run instead of using a default", () => {
  assert.throws(() => sealField("x", {}), IdentityKeyError);
  assert.throws(() => blindIndex("NID", "x", { IDENTITY_HASH_KEY: "short" }), IdentityKeyError);
});

test("phone numbers and approval expiry", () => {
  assert.equal(normaliseBdPhone("01812-345678"), "01812345678");
  assert.equal(normaliseBdPhone("8801912345678"), "01912345678");
  assert.equal(normaliseBdPhone("01212345678"), null);
  const lic = new Date("2027-06-01T00:00:00Z");
  assert.deepEqual(approvalExpiry(now, lic), lic, "a licence that expires sooner wins");
  assert.equal(approvalExpiry(now, null).getUTCFullYear(), 2028);
});

test("uploads are checked by content, not by file name", () => {
  assert.equal(sniffImageType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0])), "image/jpeg");
  assert.equal(sniffImageType(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "image/png");
  assert.equal(sniffImageType(new TextEncoder().encode("RIFF1234WEBPVP8 ")), "image/webp");
  assert.equal(sniffImageType(new TextEncoder().encode("%PDF-1.7")), null);
  assert.equal(sniffImageType(new TextEncoder().encode("<script>")), null);
});
