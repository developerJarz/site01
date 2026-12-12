/**
 * Buyer identity verification rules: statuses, allowed transitions and submission validation.
 * Kept free of database imports so the API and tests share them. This is a manual review by
 * CarHat staff of the documents a buyer uploads; it is not a check against any government system.
 */

export const VERIFICATION_STATUSES = [
  "NOT_SUBMITTED", "PENDING", "UNDER_REVIEW", "APPROVED", "REJECTED", "RESUBMISSION_REQUIRED", "SUSPENDED", "EXPIRED",
] as const;
export type VerificationStatus = (typeof VERIFICATION_STATUSES)[number];

export const DOCUMENT_TYPES = ["NID", "DRIVING_LICENCE"] as const;
export type DocumentType = (typeof DOCUMENT_TYPES)[number];
export const DOCUMENT_TYPE_LABEL: Record<DocumentType, string> = { NID: "National ID card (NID)", DRIVING_LICENCE: "Driving licence" };

export const DOCUMENT_SIDES = ["FRONT", "BACK", "SELFIE"] as const;
export type DocumentSide = (typeof DOCUMENT_SIDES)[number];

export const STATUS_LABEL: Record<VerificationStatus, string> = {
  NOT_SUBMITTED: "Not submitted",
  PENDING: "Waiting for review",
  UNDER_REVIEW: "Being reviewed",
  APPROVED: "Verified",
  REJECTED: "Rejected",
  RESUBMISSION_REQUIRED: "New documents needed",
  SUSPENDED: "Suspended",
  EXPIRED: "Expired",
};

/** The consent text version a buyer agrees to; bump it when the wording changes. */
export const CONSENT_VERSION = "2026-11-25";
export const CONSENT_TEXT = [
  "I confirm the document is mine and the details I entered match it.",
  "I agree that CarHat.bd staff may view my document images to confirm my identity manually.",
  "I understand CarHat.bd does not check my document with any government database.",
  "I understand my documents are kept privately, never shown to sellers or other buyers, and deleted when no longer needed under the retention policy.",
];

/** Approval lasts this long (or until a driving licence expires, if sooner). */
export const APPROVAL_VALID_MS = 2 * 365 * 24 * 60 * 60 * 1000;
/** Documents of rejected / withdrawn applications are deleted after this long. */
export const REJECTED_RETENTION_MS = 90 * 24 * 60 * 60 * 1000;
/** Documents of approved applications are kept this long after approval expires, then deleted. */
export const APPROVED_RETENTION_AFTER_EXPIRY_MS = 180 * 24 * 60 * 60 * 1000;

export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;
export const DOCUMENT_MIME_TYPES = ["image/jpeg", "image/png", "image/webp"];

/** Who may move an application from one status to another. */
const STAFF_TRANSITIONS: Record<VerificationStatus, VerificationStatus[]> = {
  NOT_SUBMITTED: [],
  PENDING: ["UNDER_REVIEW", "APPROVED", "REJECTED", "RESUBMISSION_REQUIRED"],
  UNDER_REVIEW: ["APPROVED", "REJECTED", "RESUBMISSION_REQUIRED", "PENDING"],
  APPROVED: ["SUSPENDED"],
  REJECTED: [],
  RESUBMISSION_REQUIRED: [],
  SUSPENDED: ["APPROVED"],
  EXPIRED: [],
};

export function canStaffMove(from: VerificationStatus, to: VerificationStatus) {
  return STAFF_TRANSITIONS[from]?.includes(to) ?? false;
}

/** A buyer may (re)submit from these statuses. */
export const SUBMITTABLE_FROM: VerificationStatus[] = ["NOT_SUBMITTED", "REJECTED", "RESUBMISSION_REQUIRED", "EXPIRED"];

export class VerificationInputError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

const OBJECT_ID = /^[a-f0-9]{24}$/i;

export interface VerificationSubmission {
  documentType: DocumentType;
  documentNumber: string;
  fullName: string;
  dateOfBirth: Date;
  licenceExpiry: Date | null;
  phone: string;
  documentIds: { FRONT: string; BACK: string; SELFIE: string | null };
  consentVersion: string;
  shareContactWithSellers: boolean;
}

/** Bangladesh mobile numbers: 01[3-9]XXXXXXXX, with or without +88. */
export function normaliseBdPhone(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const digits = value.replace(/[\s()-]/g, "").replace(/^\+?880?/, "0");
  const local = digits.startsWith("0") ? digits : `0${digits}`;
  return /^01[3-9]\d{8}$/.test(local) ? local : null;
}

export function ageOn(dob: Date, now: Date) {
  let age = now.getUTCFullYear() - dob.getUTCFullYear();
  const m = now.getUTCMonth() - dob.getUTCMonth();
  if (m < 0 || (m === 0 && now.getUTCDate() < dob.getUTCDate())) age--;
  return age;
}

export function parseVerificationSubmission(body: unknown, now: Date): VerificationSubmission {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new VerificationInputError("Send your verification details.");
  const b = body as Record<string, unknown>;

  const documentType = b.documentType as DocumentType;
  if (!(DOCUMENT_TYPES as readonly string[]).includes(documentType as string)) throw new VerificationInputError("Choose NID or driving licence.");

  const rawNumber = typeof b.documentNumber === "string" ? b.documentNumber.normalize("NFKC").replace(/[\s-]/g, "").toUpperCase() : "";
  if (documentType === "NID" && !/^(\d{10}|\d{13}|\d{17})$/.test(rawNumber)) {
    throw new VerificationInputError("NID number must be 10 digits (smart card) or 13 / 17 digits (older card).");
  }
  if (documentType === "DRIVING_LICENCE" && !/^[A-Z0-9]{8,20}$/.test(rawNumber)) {
    throw new VerificationInputError("Enter the licence number exactly as printed (8 to 20 letters and digits).");
  }

  const fullName = typeof b.fullName === "string" ? b.fullName.normalize("NFKC").replace(/\s+/g, " ").trim() : "";
  if (fullName.length < 3 || fullName.length > 100) throw new VerificationInputError("Enter your full name as it appears on the document.");

  const dateOfBirth = new Date(typeof b.dateOfBirth === "string" ? b.dateOfBirth : NaN);
  if (Number.isNaN(dateOfBirth.getTime())) throw new VerificationInputError("Enter your date of birth.");
  const age = ageOn(dateOfBirth, now);
  if (age < 18) throw new VerificationInputError("You must be at least 18 to bid on CarHat.bd.");
  if (age > 110) throw new VerificationInputError("Check your date of birth.");

  let licenceExpiry: Date | null = null;
  if (documentType === "DRIVING_LICENCE") {
    licenceExpiry = new Date(typeof b.licenceExpiry === "string" ? b.licenceExpiry : NaN);
    if (Number.isNaN(licenceExpiry.getTime())) throw new VerificationInputError("Enter the licence expiry date.");
    if (licenceExpiry <= now) throw new VerificationInputError("This driving licence has expired. Use a valid licence or your NID.");
  }

  const phone = normaliseBdPhone(b.phone);
  if (!phone) throw new VerificationInputError("Enter a Bangladesh mobile number, e.g. 01712345678.");

  const ids = (b.documentIds && typeof b.documentIds === "object" ? b.documentIds : {}) as Record<string, unknown>;
  const id = (v: unknown) => (typeof v === "string" && OBJECT_ID.test(v) ? v : null);
  const FRONT = id(ids.FRONT);
  const BACK = id(ids.BACK);
  if (!FRONT || !BACK) throw new VerificationInputError("Upload photos of the front and back of your document.");
  const SELFIE = ids.SELFIE ? id(ids.SELFIE) : null;
  if (new Set([FRONT, BACK, SELFIE].filter(Boolean)).size !== [FRONT, BACK, SELFIE].filter(Boolean).length) {
    throw new VerificationInputError("Each photo must be a different upload.");
  }

  if (b.consent !== true || b.consentVersion !== CONSENT_VERSION) {
    throw new VerificationInputError("Read and accept the consent statement to continue.");
  }

  return {
    documentType,
    documentNumber: rawNumber,
    fullName,
    dateOfBirth,
    licenceExpiry,
    phone,
    documentIds: { FRONT, BACK, SELFIE },
    consentVersion: CONSENT_VERSION,
    shareContactWithSellers: b.shareContactWithSellers === true,
  };
}

/** When an approval lapses: two years, or the licence expiry if that comes first. */
export function approvalExpiry(now: Date, licenceExpiry: Date | null) {
  const twoYears = new Date(now.getTime() + APPROVAL_VALID_MS);
  return licenceExpiry && licenceExpiry < twoYears ? licenceExpiry : twoYears;
}

/** Checks the first bytes of an upload so a renamed file can't pass as an image. */
export function sniffImageType(bytes: Uint8Array): string | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes.length >= 12 && String.fromCharCode(...bytes.slice(0, 4)) === "RIFF" && String.fromCharCode(...bytes.slice(8, 12)) === "WEBP") return "image/webp";
  return null;
}
