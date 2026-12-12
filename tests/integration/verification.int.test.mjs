// Identity verification against an in-memory MongoDB replica set. Storage (Cloudinary) is never
// called: documents are inserted as already-uploaded records.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet, svc, M, CONSENT_VERSION;
const req = () => new Request("https://carhat.bd/api/test", { headers: { "x-forwarded-for": "198.51.100.7" } });

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const uri = replSet.getUri("carhat_kyc_test");
  assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/);
  process.env.MONGODB_URI = uri;
  process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.IDENTITY_HASH_KEY = randomBytes(32).toString("base64");
  for (const k of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "BREVO_API_KEY"]) delete process.env[k];
  svc = await import("../../src/lib/identity/service.ts");
  ({ CONSENT_VERSION } = await import("../../src/lib/identity/rules.ts"));
  const { connectToDatabase } = await import("../../src/lib/db.ts");
  await connectToDatabase();
  M = {
    User: (await import("../../src/lib/models/User.ts")).User,
    V: (await import("../../src/lib/models/BidderVerification.ts")).BidderVerification,
    Doc: (await import("../../src/lib/models/VerificationDocument.ts")).VerificationDocument,
    Audit: (await import("../../src/lib/models/AuditLog.ts")).AuditLog,
    Notification: (await import("../../src/lib/models/Notification.ts")).Notification,
    mongoose: (await import("mongoose")).default,
  };
  await Promise.all([M.V.syncIndexes(), M.Doc.syncIndexes()]);
});
after(async () => {
  await M?.mongoose?.disconnect().catch(() => {});
  await replSet?.stop();
});

let n = 0;
async function user(role = "buyer") {
  n++;
  return String((await M.User.create({ name: `Person ${n}`, email: `p${n}-${randomBytes(4).toString("hex")}@test.local`, password: "x", role }))._id);
}
async function docs(userId) {
  const mk = (side) => M.Doc.create({ userId, side, storage: { provider: "cloudinary", publicId: `test/${randomBytes(6).toString("hex")}`, format: "webp", resourceType: "image" }, mimeType: "image/webp", bytes: 1000, sha256: randomBytes(32).toString("hex") });
  const [f, b] = await Promise.all([mk("FRONT"), mk("BACK")]);
  return { FRONT: String(f._id), BACK: String(b._id) };
}
const body = (documentIds, documentNumber = "1990123456") => ({
  documentType: "NID", documentNumber, fullName: "Rahim Uddin", dateOfBirth: "1990-05-01", phone: "01712345678",
  documentIds, consent: true, consentVersion: CONSENT_VERSION,
});
const staff = (id, canViewDocuments = true) => ({ id, role: "moderator", canViewDocuments });
const msg = async (p) => { try { await p; return "OK"; } catch (e) { return e.message; } };

test("submission stores the number encrypted, shows only the last four digits, and audits it", async () => {
  const u = await user();
  const own = await svc.submitVerification(u, body(await docs(u)), req());
  assert.equal(own.status, "PENDING");
  assert.equal(own.documentNumberMasked, "•••• 3456");
  assert.equal(JSON.stringify(own).includes("1990123456"), false);
  const raw = await M.V.findOne({ userId: u }).select("+documentNumberSealed +documentNumberHash").lean();
  assert.equal(raw.documentNumberSealed.includes("1990123456"), false);
  assert.ok(raw.documentNumberHash);
  assert.equal(await M.Audit.countDocuments({ subjectUserId: u, action: "verification.submitted" }), 1);
  assert.equal(await msg(svc.submitVerification(u, body(await docs(u)), req())), "Your application is already with our team.");
});

test("documents must belong to the applicant, and the same document can't verify two accounts", async () => {
  const [a, b] = [await user(), await user()];
  const aDocs = await docs(a);
  assert.equal(await msg(svc.submitVerification(b, body(aDocs, "1234567890"), req())), "Upload your photos again, then submit.");
  await svc.submitVerification(a, body(aDocs, "5555555555"), req());
  assert.equal(await msg(svc.submitVerification(b, body(await docs(b), "555 555 5555"), req())),
    "This document is already linked to another CarHat account. Contact support if this is a mistake.");
  assert.equal(await M.Audit.countDocuments({ action: "verification.duplicate_document" }), 1);
});

test("staff review: transitions, required reasons, phone confirmation, no self-review, rejected applicants can resubmit", async () => {
  const applicant = await user();
  const mod = await user("moderator");
  await svc.submitVerification(applicant, body(await docs(applicant), "7777777777"), req());
  const v = await M.V.findOne({ userId: applicant }).lean();
  const id = String(v._id);

  assert.equal(await msg(svc.staffDecide(id, staff(applicant), "start_review", {}, req())), "You can't review your own application.");
  await svc.staffDecide(id, staff(mod), "start_review", {}, req());
  assert.equal(await msg(svc.staffDecide(id, staff(mod), "reject", { reason: "no" }, req())), "Give the applicant a short reason (at least 5 characters).");
  assert.equal(await msg(svc.staffDecide(id, staff(mod), "approve", {}, req())), "Confirm the applicant's phone number before approving.");
  await svc.staffDecide(id, staff(mod), "request_resubmission", { reason: "The back photo is blurry." }, req());
  let own = await svc.getOwnVerification(applicant);
  assert.equal(own.status, "RESUBMISSION_REQUIRED");
  assert.equal(own.decisionReason, "The back photo is blurry.");
  assert.equal(own.canSubmit, true);
  assert.equal(await M.Notification.countDocuments({ userId: applicant, type: "VERIFICATION_RESUBMIT" }), 1);

  await svc.submitVerification(applicant, body(await docs(applicant), "7777777777"), req());
  await svc.staffDecide(id, staff(mod), "approve", { phoneVerified: true }, req());
  own = await svc.getOwnVerification(applicant);
  assert.equal(own.status, "APPROVED");
  assert.equal(own.canBid, true);
  assert.equal(own.phoneVerified, true);
  assert.equal(await msg(svc.staffDecide(id, staff(mod), "reject", { reason: "Changed mind" }, req())), "Can't reject an application that is verified.");
  await svc.staffDecide(id, staff(mod), "suspend", { reason: "Fake bidding reported" }, req());
  assert.equal((await svc.getOwnVerification(applicant)).canBid, false);

  const trail = await M.Audit.find({ targetId: id }).sort({ createdAt: 1 }).lean();
  assert.deepEqual(trail.map((t) => t.action).filter((a) => a !== "verification.submitted"),
    ["verification.start_review", "verification.request_resubmission", "verification.approve", "verification.suspend"]);
  await assert.rejects(M.Audit.deleteMany({ targetId: id }), /append-only/);
  await assert.rejects(M.Audit.updateOne({ targetId: id }, { $set: { action: "x" } }), /append-only/);
});

test("private documents: staff without document access can't open images or full numbers", async () => {
  const applicant = await user();
  const mod = await user("moderator");
  const d = await docs(applicant);
  await svc.submitVerification(applicant, body(d, "8888888888"), req());
  const v = await M.V.findOne({ userId: applicant }).lean();
  assert.equal(await msg(svc.streamDocumentForStaff(d.FRONT, staff(mod, false), req())), "Your role can't open identity documents.");
  const limited = await svc.staffDetail(String(v._id), staff(mod, false), req());
  assert.equal(limited.documentNumber, null);
  assert.equal(limited.dateOfBirth, null);
  const full = await svc.staffDetail(String(v._id), staff(mod, true), req());
  assert.equal(full.documentNumber, "8888888888");
  assert.equal(full.dateOfBirth, "1990-05-01");
  assert.equal(await M.Audit.countDocuments({ targetId: String(v._id), action: "verification.details_viewed" }), 1, "only the full view is logged as a view");
  // The document record never carries a URL.
  const stored = await M.Doc.findById(d.FRONT).lean();
  assert.equal(stored.storage, undefined, "storage location isn't selected by default");
  assert.equal(JSON.stringify(full).includes("cloudinary"), false);
});
