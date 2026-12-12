import "server-only";
import { Types } from "mongoose";
import { connectToDatabase } from "../db";
import { BidderVerification, type IBidderVerification } from "../models/BidderVerification";
import { VerificationDocument } from "../models/VerificationDocument";
import { User } from "../models/User";
import { audit } from "../audit";
import { notify } from "../notifications";
import { ApiError } from "../api-error";
import { withTransaction } from "../auction/service";
import { blindIndex, hashIp, lastFour, maskDocumentNumber, openField, sealField } from "./crypto";
import {
  APPROVED_RETENTION_AFTER_EXPIRY_MS, REJECTED_RETENTION_MS, STATUS_LABEL, SUBMITTABLE_FROM, approvalExpiry, canStaffMove,
  parseVerificationSubmission, type DocumentSide, type VerificationStatus,
} from "./rules";
import { destroyIdentityImage, fetchIdentityImage, storeIdentityImage } from "./storage";

const ACTIVE_CLAIM: VerificationStatus[] = ["PENDING", "UNDER_REVIEW", "APPROVED", "SUSPENDED"];

/** What the applicant sees about their own application. No document images, no full number. */
export function ownView(v: (Partial<IBidderVerification> & { status: VerificationStatus }) | null) {
  const status = v?.status || "NOT_SUBMITTED";
  return {
    status,
    statusLabel: STATUS_LABEL[status],
    canSubmit: SUBMITTABLE_FROM.includes(status),
    canBid: status === "APPROVED" && (!v?.expiresAt || v.expiresAt > new Date()),
    documentType: v?.documentType || null,
    documentNumberMasked: v?.documentNumberLast4 ? maskDocumentNumber(v.documentNumberLast4) : null,
    fullName: v?.fullName || "",
    phone: v?.phone || "",
    phoneVerified: !!v?.phoneVerified,
    shareContactWithSellers: !!v?.shareContactWithSellers,
    decisionReason: status === "REJECTED" || status === "RESUBMISSION_REQUIRED" || status === "SUSPENDED" ? v?.decisionReason || "" : "",
    submittedAt: v?.submittedAt || null,
    approvedAt: v?.approvedAt || null,
    expiresAt: v?.expiresAt || null,
    submissionCount: v?.submissionCount || 0,
  };
}

export async function getOwnVerification(userId: string) {
  await connectToDatabase();
  return ownView(await BidderVerification.findOne({ userId }).lean());
}

export async function uploadIdentityDocument(userId: string, side: DocumentSide, file: File) {
  await connectToDatabase();
  const v = await BidderVerification.findOne({ userId }).select("status").lean();
  if (v && !SUBMITTABLE_FROM.includes(v.status)) throw new ApiError("Your application is already with our team.", 409);
  const pending = await VerificationDocument.countDocuments({ userId, status: "UPLOADED" });
  if (pending >= 10) throw new ApiError("Too many unsent uploads. Submit your application or try again tomorrow.", 429);
  const stored = await storeIdentityImage(file, userId);
  const doc = await VerificationDocument.create({
    userId, side, storage: { provider: "cloudinary", publicId: stored.publicId, format: stored.format, resourceType: "image" },
    mimeType: stored.mimeType, bytes: stored.bytes, sha256: stored.sha256, status: "UPLOADED",
  });
  return { id: String(doc._id), side };
}

async function deleteDocuments(filter: Record<string, unknown>, reason: string, actor: { id?: string | null; role?: string }) {
  const docs = await VerificationDocument.find({ ...filter, status: { $ne: "DELETED" } }).select("+storage").lean();
  let deleted = 0;
  for (const d of docs) {
    try {
      if (d.storage?.publicId) await destroyIdentityImage(d.storage.publicId);
      await VerificationDocument.updateOne({ _id: d._id }, { $set: { status: "DELETED", deletedAt: new Date(), deletedReason: reason }, $unset: { storage: 1 } });
      await audit({ actorId: actor.id || null, actorRole: actor.role || "system", action: "verification.document_deleted", targetType: "verification_document", targetId: String(d._id), subjectUserId: String(d.userId), details: { reason, side: d.side } });
      deleted++;
    } catch (error) {
      console.error("Couldn't delete identity document", String(d._id), error);
    }
  }
  return deleted;
}

export async function submitVerification(userId: string, body: unknown, req: Request) {
  await connectToDatabase();
  const now = new Date();
  const input = parseVerificationSubmission(body, now);
  const existing = await BidderVerification.findOne({ userId }).lean();
  if (existing && !SUBMITTABLE_FROM.includes(existing.status)) throw new ApiError("Your application is already with our team.", 409);

  const ids = [input.documentIds.FRONT, input.documentIds.BACK, input.documentIds.SELFIE].filter(Boolean) as string[];
  const docs = await VerificationDocument.find({ _id: { $in: ids }, userId, status: "UPLOADED" }).lean();
  const bySide = new Map(docs.map((d) => [String(d._id), d.side]));
  if (bySide.get(input.documentIds.FRONT) !== "FRONT" || bySide.get(input.documentIds.BACK) !== "BACK" || (input.documentIds.SELFIE && bySide.get(input.documentIds.SELFIE) !== "SELFIE")) {
    throw new ApiError("Upload your photos again, then submit.", 400);
  }

  const hash = blindIndex(input.documentType, input.documentNumber);
  const clash = await BidderVerification.findOne({ userId: { $ne: userId }, documentNumberHash: hash, status: { $in: ACTIVE_CLAIM } }).select("_id userId").lean();
  if (clash) {
    await audit({ actorId: userId, actorRole: "buyer", action: "verification.duplicate_document", targetType: "verification", targetId: String(clash._id), subjectUserId: userId, details: { otherUserId: String(clash.userId) }, req });
    throw new ApiError("This document is already linked to another CarHat account. Contact support if this is a mistake.", 409, "DUPLICATE_DOCUMENT");
  }

  const previousDocIds = existing?.documentIds || [];
  const saved = await withTransaction(async (s) => {
    const v = await BidderVerification.findOneAndUpdate(
      { userId, status: { $in: existing ? [existing.status] : ["NOT_SUBMITTED"] } },
      {
        $set: {
          status: "PENDING", documentType: input.documentType, fullName: input.fullName,
          documentNumberSealed: sealField(input.documentNumber), documentNumberHash: hash, documentNumberLast4: lastFour(input.documentNumber),
          dateOfBirthSealed: sealField(input.dateOfBirth.toISOString().slice(0, 10)), licenceExpiry: input.licenceExpiry,
          phone: input.phone, phoneVerified: false, phoneVerifiedMethod: null, shareContactWithSellers: input.shareContactWithSellers,
          consent: { version: input.consentVersion, acceptedAt: now, ipHash: hashIp(req.headers.get("x-nf-client-connection-ip") || req.headers.get("x-forwarded-for")?.split(",")[0] || "") },
          documentIds: ids.map((id) => new Types.ObjectId(id)), submittedAt: now, reviewerId: null, reviewStartedAt: null,
          decidedAt: null, decisionReason: "", approvedAt: null, expiresAt: null, retainDocumentsUntil: null,
        },
        $inc: { submissionCount: 1 },
      },
      { upsert: !existing, new: true, session: s }
    );
    if (!v) throw new ApiError("Your application changed in another tab. Reload and try again.", 409);
    await VerificationDocument.updateMany({ _id: { $in: ids } }, { $set: { status: "SUBMITTED", verificationId: v._id } }, { session: s });
    await audit({ actorId: userId, actorRole: "buyer", action: "verification.submitted", targetType: "verification", targetId: String(v._id), subjectUserId: userId, details: { documentType: input.documentType, submission: v.submissionCount }, req }, s);
    return v;
  });

  // Images from an earlier, replaced application are no longer needed.
  const stale = previousDocIds.map(String).filter((id) => !ids.includes(id));
  if (stale.length) await deleteDocuments({ _id: { $in: stale } }, "replaced_by_resubmission", { id: userId, role: "buyer" });
  return ownView(saved.toObject());
}

/* ─────────────────────────── Staff ─────────────────────────── */

export interface StaffActor {
  id: string;
  role: string;
  canViewDocuments: boolean;
}

export type StaffAction = "start_review" | "return_to_queue" | "approve" | "reject" | "request_resubmission" | "suspend" | "reinstate";

const ACTION_TARGET: Record<StaffAction, VerificationStatus> = {
  start_review: "UNDER_REVIEW", return_to_queue: "PENDING", approve: "APPROVED", reject: "REJECTED",
  request_resubmission: "RESUBMISSION_REQUIRED", suspend: "SUSPENDED", reinstate: "APPROVED",
};

export async function staffDecide(
  verificationId: string,
  actor: StaffActor,
  action: StaffAction,
  opts: { reason?: string; note?: string; phoneVerified?: boolean },
  req: Request
) {
  const to = ACTION_TARGET[action];
  if (!to) throw new ApiError("Unknown action.");
  const reason = (opts.reason || "").trim().slice(0, 500);
  if (["reject", "request_resubmission", "suspend"].includes(action) && reason.length < 5) {
    throw new ApiError("Give the applicant a short reason (at least 5 characters).");
  }
  if (action === "approve" && opts.phoneVerified !== true) {
    throw new ApiError("Confirm the applicant's phone number before approving.");
  }

  const now = new Date();
  const v = await withTransaction(async (s) => {
    const cur = await BidderVerification.findById(verificationId).session(s);
    if (!cur) throw new ApiError("Application not found.", 404);
    if (!canStaffMove(cur.status, to)) throw new ApiError(`Can't ${action.replace(/_/g, " ")} an application that is ${STATUS_LABEL[cur.status].toLowerCase()}.`, 409);
    if (String(cur.userId) === actor.id) throw new ApiError("You can't review your own application.", 403);
    const set: Record<string, unknown> = { status: to };
    if (action === "start_review") Object.assign(set, { reviewerId: actor.id, reviewStartedAt: now });
    if (action === "return_to_queue") Object.assign(set, { reviewerId: null, reviewStartedAt: null });
    if (["approve", "reject", "request_resubmission", "suspend", "reinstate"].includes(action)) {
      Object.assign(set, { reviewerId: actor.id, decidedAt: now, decisionReason: action === "approve" || action === "reinstate" ? "" : reason });
    }
    if (action === "approve") {
      const expiresAt = approvalExpiry(now, cur.licenceExpiry || null);
      Object.assign(set, { approvedAt: now, expiresAt, phoneVerified: true, phoneVerifiedMethod: "STAFF_CALL", retainDocumentsUntil: new Date(expiresAt.getTime() + APPROVED_RETENTION_AFTER_EXPIRY_MS) });
    }
    if (action === "reject" || action === "request_resubmission") Object.assign(set, { retainDocumentsUntil: new Date(now.getTime() + REJECTED_RETENTION_MS) });
    const updated = await BidderVerification.findOneAndUpdate(
      { _id: cur._id, status: cur.status },
      { $set: set, ...(opts.note ? { $push: { internalNotes: { authorId: actor.id, note: opts.note.slice(0, 1000), createdAt: now } } } : {}) },
      { new: true, session: s }
    );
    if (!updated) throw new ApiError("Someone else just updated this application. Reload it.", 409);
    await audit({
      actorId: actor.id, actorRole: actor.role, action: `verification.${action}`, targetType: "verification", targetId: String(cur._id),
      subjectUserId: String(cur.userId), details: { from: cur.status, to, reason: reason || undefined, notes: opts.note ? true : undefined }, req,
    }, s);
    return updated.toObject();
  });

  const messages: Partial<Record<StaffAction, Parameters<typeof notify>[1]>> = {
    approve: { type: "VERIFICATION_APPROVED", title: "You're verified to bid on CarHat.bd", body: "You can now bid on cars that require verified buyers.", link: "/account/verification", email: true },
    reinstate: { type: "VERIFICATION_APPROVED", title: "Your bidding verification is active again", link: "/account/verification", email: true },
    reject: { type: "VERIFICATION_REJECTED", title: "We couldn't verify your identity", body: reason, link: "/account/verification", email: true },
    request_resubmission: { type: "VERIFICATION_RESUBMIT", title: "We need new photos of your document", body: reason, link: "/account/verification", email: true },
    suspend: { type: "VERIFICATION_SUSPENDED", title: "Your bidding verification is suspended", body: reason, link: "/account/verification", email: true },
  };
  if (messages[action]) await notify([v.userId], messages[action]!);
  return v;
}

export async function addInternalNote(verificationId: string, actor: StaffActor, note: string, req: Request) {
  const text = note.trim().slice(0, 1000);
  if (text.length < 2) throw new ApiError("Write a note first.");
  await connectToDatabase();
  const r = await BidderVerification.updateOne({ _id: verificationId }, { $push: { internalNotes: { authorId: actor.id, note: text, createdAt: new Date() } } });
  if (!r.matchedCount) throw new ApiError("Application not found.", 404);
  await audit({ actorId: actor.id, actorRole: actor.role, action: "verification.note_added", targetType: "verification", targetId: verificationId, details: {}, req });
}

/** Staff view of one application. The full document number is decrypted only for staff allowed to see documents. */
export async function staffDetail(verificationId: string, actor: StaffActor, req: Request) {
  await connectToDatabase();
  const v = await BidderVerification.findById(verificationId).select("+internalNotes +documentNumberSealed +dateOfBirthSealed").lean();
  if (!v) throw new ApiError("Application not found.", 404);
  const [user, docs, notesAuthors] = await Promise.all([
    User.findById(v.userId).select("name email phone role status createdAt avatar city").lean(),
    VerificationDocument.find({ _id: { $in: v.documentIds } }).select("side status mimeType bytes createdAt deletedAt").lean(),
    User.find({ _id: { $in: [...(v.internalNotes || []).map((n) => n.authorId), v.reviewerId].filter((x): x is NonNullable<typeof x> => !!x) } }).select("name").lean(),
  ]);
  const names = new Map(notesAuthors.map((u) => [String(u._id), u.name]));
  let documentNumber: string | null = null;
  let dateOfBirth: string | null = null;
  if (actor.canViewDocuments) {
    documentNumber = v.documentNumberSealed ? openField(v.documentNumberSealed) : null;
    dateOfBirth = v.dateOfBirthSealed ? openField(v.dateOfBirthSealed) : null;
    await audit({ actorId: actor.id, actorRole: actor.role, action: "verification.details_viewed", targetType: "verification", targetId: String(v._id), subjectUserId: String(v.userId), details: {}, req });
  }
  return {
    _id: String(v._id),
    status: v.status,
    documentType: v.documentType,
    fullName: v.fullName,
    documentNumber,
    documentNumberMasked: maskDocumentNumber(v.documentNumberLast4 || ""),
    dateOfBirth,
    licenceExpiry: v.licenceExpiry,
    phone: v.phone,
    phoneVerified: v.phoneVerified,
    shareContactWithSellers: v.shareContactWithSellers,
    consent: v.consent,
    submissionCount: v.submissionCount,
    submittedAt: v.submittedAt,
    reviewer: v.reviewerId ? { id: String(v.reviewerId), name: names.get(String(v.reviewerId)) || "Staff" } : null,
    reviewStartedAt: v.reviewStartedAt,
    decidedAt: v.decidedAt,
    decisionReason: v.decisionReason,
    approvedAt: v.approvedAt,
    expiresAt: v.expiresAt,
    retainDocumentsUntil: v.retainDocumentsUntil,
    notes: (v.internalNotes || []).map((n) => ({ note: n.note, createdAt: n.createdAt, author: names.get(String(n.authorId)) || "Staff" })),
    documents: docs.map((d) => ({ id: String(d._id), side: d.side, status: d.status, bytes: d.bytes, createdAt: d.createdAt, deletedAt: d.deletedAt })),
    applicant: user ? { id: String(user._id), name: user.name, email: user.email, phone: user.phone, role: user.role, status: user.status, city: user.city, joinedAt: user.createdAt } : null,
  };
}

/** Streams one document image to authorised staff, after recording who opened it. */
export async function streamDocumentForStaff(documentId: string, actor: StaffActor, req: Request) {
  if (!actor.canViewDocuments) throw new ApiError("Your role can't open identity documents.", 403);
  await connectToDatabase();
  const d = await VerificationDocument.findById(documentId).select("+storage").lean();
  if (!d || d.status === "DELETED" || !d.storage?.publicId) throw new ApiError("Document not found or already deleted.", 404);
  await audit({ actorId: actor.id, actorRole: actor.role, action: "verification.document_viewed", targetType: "verification_document", targetId: String(d._id), subjectUserId: String(d.userId), details: { side: d.side, verificationId: String(d.verificationId || "") }, req });
  const upstream = await fetchIdentityImage(d.storage.publicId, d.storage.format || "webp");
  return new Response(upstream.body, {
    headers: {
      "Content-Type": upstream.headers.get("content-type") || d.mimeType,
      "Cache-Control": "private, no-store, max-age=0",
      "Content-Disposition": "inline",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}

/** Secure deletion of an application's images (decided applications only), e.g. at the applicant's request. */
export async function staffDeleteDocuments(verificationId: string, actor: StaffActor, reason: string) {
  await connectToDatabase();
  const v = await BidderVerification.findById(verificationId).select("status documentIds userId").lean();
  if (!v) throw new ApiError("Application not found.", 404);
  if (["PENDING", "UNDER_REVIEW"].includes(v.status)) throw new ApiError("Decide the application before deleting its documents.", 409);
  if (reason.trim().length < 5) throw new ApiError("Record why the documents are being deleted.");
  return deleteDocuments({ _id: { $in: v.documentIds } }, reason.trim().slice(0, 200), { id: actor.id, role: actor.role });
}

/** Expires approvals, and deletes images that have passed their retention date or were never submitted. */
export async function sweepVerifications(now = new Date()) {
  await connectToDatabase();
  const expiring = await BidderVerification.find({ status: "APPROVED", expiresAt: { $lte: now } }).select("_id userId").limit(200).lean();
  for (const v of expiring) {
    const r = await BidderVerification.updateOne({ _id: v._id, status: "APPROVED" }, { $set: { status: "EXPIRED" } });
    if (r.modifiedCount) {
      await audit({ actorRole: "system", action: "verification.expired", targetType: "verification", targetId: String(v._id), subjectUserId: String(v.userId) });
      await notify([v.userId], { type: "VERIFICATION_EXPIRED", title: "Your bidding verification has expired", body: "Submit your document again to keep bidding.", link: "/account/verification", email: true });
    }
  }
  const retention = await BidderVerification.find({ retainDocumentsUntil: { $lte: now }, status: { $nin: ["PENDING", "UNDER_REVIEW"] } }).select("documentIds").limit(100).lean();
  let deleted = 0;
  for (const v of retention) deleted += await deleteDocuments({ _id: { $in: v.documentIds } }, "retention_period_ended", { role: "system" });
  deleted += await deleteDocuments({ status: "UPLOADED", createdAt: { $lte: new Date(now.getTime() - 24 * 60 * 60 * 1000) } }, "never_submitted", { role: "system" });
  return { expired: expiring.length, documentsDeleted: deleted };
}
