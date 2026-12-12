/**
 * Auction rules with no database or framework imports, so the bidding engine, the API and the
 * tests all share one source of truth. Every amount is whole BDT (taka).
 */

export const AUCTION_STATUSES = [
  "DRAFT", "SCHEDULED", "ACTIVE", "PAUSED", "ENDED", "PENDING_SALE", "SOLD", "UNSOLD", "CANCELLED",
] as const;
export type AuctionStatus = (typeof AUCTION_STATUSES)[number];

/** Statuses in which an auction still occupies its listing (only one such auction per listing). */
export const OPEN_STATUSES: AuctionStatus[] = ["DRAFT", "SCHEDULED", "ACTIVE", "PAUSED", "ENDED", "PENDING_SALE"];
export const FINAL_STATUSES: AuctionStatus[] = ["SOLD", "UNSOLD", "CANCELLED"];

export const BID_STATUSES = ["LEADING", "OUTBID", "WON", "LOST", "ACCEPTED", "DECLINED", "VOID"] as const;
export type BidStatus = (typeof BID_STATUSES)[number];

export const SALE_TYPES = ["fixed", "auction", "both"] as const;
export type SaleType = (typeof SALE_TYPES)[number];

export const LIMITS = {
  minStartingPrice: 10_000,
  maxPrice: 1_000_000_000,
  minIncrement: 1_000,
  minDurationMs: 60 * 60 * 1000, // 1 hour
  maxDurationMs: 30 * 24 * 60 * 60 * 1000, // 30 days
  maxScheduleAheadMs: 60 * 24 * 60 * 60 * 1000, // 60 days
  extensionWindowSeconds: { min: 30, max: 30 * 60 },
  extensionSeconds: { min: 30, max: 30 * 60 },
  maxExtensions: 50,
  termsMax: 3000,
  /** How long the seller has to accept or decline once bidding has closed. */
  sellerDecisionMs: 72 * 60 * 60 * 1000,
  /** How long a counteroffer or direct offer stays open by default. */
  offerTtlMs: 48 * 60 * 60 * 1000,
} as const;

export class AuctionRuleError extends Error {
  status: number;
  code: string;
  constructor(message: string, code = "INVALID", status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export interface AuctionConfigInput {
  startingPrice: number;
  minIncrement: number;
  reservePrice?: number | null;
  startsAt: Date;
  endsAt: Date;
  autoExtend: { enabled: boolean; windowSeconds: number; extendSeconds: number; maxExtensions: number };
  directOffersEnabled: boolean;
  requireVerification: boolean;
  terms: string;
}

const toInt = (v: unknown) => {
  const n = typeof v === "string" ? Number(v.replace(/[,\s৳]/g, "")) : Number(v);
  return Number.isFinite(n) ? Math.round(n) : NaN;
};
const toDate = (v: unknown) => {
  if (v instanceof Date) return v;
  if (typeof v !== "string" && typeof v !== "number") return new Date(NaN);
  return new Date(v);
};

/**
 * Validates what a seller sends to set up bidding. Unknown fields are dropped. `now` is the server
 * clock; a start time in the past (or missing) means "start now".
 */
export function parseAuctionConfig(body: unknown, now: Date, askingPrice?: number): AuctionConfigInput {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new AuctionRuleError("Send the bidding settings.");
  const b = body as Record<string, unknown>;

  const startingPrice = toInt(b.startingPrice);
  if (!Number.isInteger(startingPrice) || startingPrice < LIMITS.minStartingPrice || startingPrice > LIMITS.maxPrice) {
    throw new AuctionRuleError(`Starting bid must be between ৳${LIMITS.minStartingPrice.toLocaleString("en-IN")} and ৳${LIMITS.maxPrice.toLocaleString("en-IN")}.`);
  }
  if (askingPrice && startingPrice > askingPrice) throw new AuctionRuleError("Starting bid can't be higher than the asking price.");

  const minIncrement = toInt(b.minIncrement);
  if (!Number.isInteger(minIncrement) || minIncrement < LIMITS.minIncrement || minIncrement > startingPrice) {
    throw new AuctionRuleError(`Minimum increment must be at least ৳${LIMITS.minIncrement.toLocaleString("en-IN")} and no more than the starting bid.`);
  }

  let reservePrice: number | null = null;
  if (b.reservePrice !== undefined && b.reservePrice !== null && b.reservePrice !== "") {
    reservePrice = toInt(b.reservePrice);
    if (!Number.isInteger(reservePrice) || reservePrice < startingPrice || reservePrice > LIMITS.maxPrice) {
      throw new AuctionRuleError("Reserve price must be at least the starting bid.");
    }
  }

  const rawStart = b.startsAt ? toDate(b.startsAt) : now;
  if (Number.isNaN(rawStart.getTime())) throw new AuctionRuleError("Choose a valid start time.");
  const startsAt = rawStart.getTime() < now.getTime() ? now : rawStart;
  if (startsAt.getTime() - now.getTime() > LIMITS.maxScheduleAheadMs) throw new AuctionRuleError("Auctions can be scheduled at most 60 days ahead.");

  const endsAt = toDate(b.endsAt);
  if (Number.isNaN(endsAt.getTime())) throw new AuctionRuleError("Choose a valid end time.");
  const duration = endsAt.getTime() - startsAt.getTime();
  if (duration < LIMITS.minDurationMs) throw new AuctionRuleError("An auction must run for at least 1 hour.");
  if (duration > LIMITS.maxDurationMs) throw new AuctionRuleError("An auction can run for at most 30 days.");

  const ae = (b.autoExtend && typeof b.autoExtend === "object" ? b.autoExtend : {}) as Record<string, unknown>;
  const clamp = (v: unknown, lo: number, hi: number, dflt: number) => {
    const n = toInt(v);
    return Number.isInteger(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
  };
  const autoExtend = {
    enabled: ae.enabled === undefined ? true : ae.enabled === true,
    windowSeconds: clamp(ae.windowSeconds, LIMITS.extensionWindowSeconds.min, LIMITS.extensionWindowSeconds.max, 120),
    extendSeconds: clamp(ae.extendSeconds, LIMITS.extensionSeconds.min, LIMITS.extensionSeconds.max, 120),
    maxExtensions: clamp(ae.maxExtensions, 0, LIMITS.maxExtensions, 20),
  };

  const terms = typeof b.terms === "string" ? b.terms.trim().slice(0, LIMITS.termsMax) : "";

  return {
    startingPrice,
    minIncrement,
    reservePrice,
    startsAt,
    endsAt,
    autoExtend,
    directOffersEnabled: b.directOffersEnabled === true,
    // Verified bidders are the default; a seller has to opt out explicitly.
    requireVerification: b.requireVerification !== false,
    terms,
  };
}

/** Fields a seller may never change once the first bid exists. */
export const LOCKED_AFTER_FIRST_BID = ["startingPrice", "minIncrement", "reservePrice", "startsAt", "endsAt", "autoExtend", "requireVerification"] as const;

export interface AuctionState {
  status: AuctionStatus;
  startsAt: Date;
  endsAt: Date;
  startingPrice: number;
  minIncrement: number;
  currentHighestBid: number;
  bidCount: number;
}

/** The status an auction should have at `now`, given only time passing (no settlement side effects). */
export function effectiveStatus(a: Pick<AuctionState, "status" | "startsAt" | "endsAt">, now: Date): AuctionStatus {
  if (a.status === "SCHEDULED" && now >= a.startsAt) return now >= a.endsAt ? "ENDED" : "ACTIVE";
  if (a.status === "ACTIVE" && now >= a.endsAt) return "ENDED";
  return a.status;
}

export function minimumNextBid(a: Pick<AuctionState, "bidCount" | "startingPrice" | "currentHighestBid" | "minIncrement">): number {
  return a.bidCount === 0 ? a.startingPrice : a.currentHighestBid + a.minIncrement;
}

export interface BidderContext {
  userId: string;
  sellerId: string;
  accountSuspended: boolean;
  verification: { status: string; expiresAt?: Date | null } | null;
  requireVerification: boolean;
}

export function isVerificationActive(v: BidderContext["verification"], now: Date) {
  return !!v && v.status === "APPROVED" && (!v.expiresAt || v.expiresAt > now);
}

/** Throws the reason a bid can't be accepted; returns the parsed amount when it can. */
export function validateBid(a: AuctionState, bidder: BidderContext, rawAmount: unknown, now: Date): number {
  if (bidder.accountSuspended) throw new AuctionRuleError("Your account can't place bids right now.", "ACCOUNT_SUSPENDED", 403);
  if (bidder.userId === bidder.sellerId) throw new AuctionRuleError("You can't bid on your own car.", "SELF_BID", 403);
  if (bidder.requireVerification && !isVerificationActive(bidder.verification, now)) {
    throw new AuctionRuleError("Verify your identity before bidding on this car.", "VERIFICATION_REQUIRED", 403);
  }
  const status = effectiveStatus(a, now);
  if (status === "SCHEDULED" || status === "DRAFT") throw new AuctionRuleError("Bidding hasn't started yet.", "NOT_STARTED", 409);
  if (status === "PAUSED") throw new AuctionRuleError("Bidding is paused for this car.", "PAUSED", 409);
  if (status !== "ACTIVE") throw new AuctionRuleError("Bidding has closed for this car.", "CLOSED", 409);

  if (typeof rawAmount !== "number" && typeof rawAmount !== "string") throw new AuctionRuleError("Enter your bid in taka.");
  const amount = toInt(rawAmount);
  if (!Number.isInteger(amount) || amount <= 0 || amount > LIMITS.maxPrice) throw new AuctionRuleError("Enter a valid bid in taka.");
  const min = minimumNextBid(a);
  if (amount < min) throw new AuctionRuleError(`Your bid must be at least ৳${min.toLocaleString("en-IN")}.`, "BELOW_MINIMUM", 409);
  return amount;
}

/** Anti-sniping: the new end time if a bid at `now` falls inside the closing window, else null. */
export function extensionFor(
  a: { endsAt: Date; autoExtend?: { enabled: boolean; windowSeconds: number; extendSeconds: number; maxExtensions: number }; extensionCount?: number },
  now: Date
): Date | null {
  const ae = a.autoExtend;
  if (!ae?.enabled) return null;
  if ((a.extensionCount || 0) >= ae.maxExtensions) return null;
  const remaining = a.endsAt.getTime() - now.getTime();
  if (remaining <= 0 || remaining > ae.windowSeconds * 1000) return null;
  // Extend from the current end time so repeated late bids keep the gap predictable.
  return new Date(a.endsAt.getTime() + ae.extendSeconds * 1000);
}

export type SettlementOutcome = "NO_BIDS" | "RESERVE_NOT_MET" | "RESERVE_MET";

export function settlementOutcome(highestBid: number | null, reservePrice: number | null | undefined): SettlementOutcome {
  if (!highestBid) return "NO_BIDS";
  if (reservePrice && highestBid < reservePrice) return "RESERVE_NOT_MET";
  return "RESERVE_MET";
}

/** The status an auction moves to the moment bidding closes. */
export function statusAfterClose(outcome: SettlementOutcome): AuctionStatus {
  // With no bids there is nothing to review. Otherwise the seller confirms (or declines) the result.
  return outcome === "NO_BIDS" ? "UNSOLD" : "ENDED";
}

/**
 * The only shape of an auction that may leave the server for anyone except staff. The reserve
 * amount never appears; whether it has been met is only shown once there is at least one bid.
 */
export function publicAuction(a: Record<string, any>, now: Date) {
  const status = effectiveStatus(a as AuctionState, now);
  const hasReserve = typeof a.reservePrice === "number" && a.reservePrice > 0;
  return {
    _id: String(a._id),
    listingId: String(a.listingId?._id || a.listingId),
    status,
    startingPrice: a.startingPrice,
    minIncrement: a.minIncrement,
    currentHighestBid: a.bidCount > 0 ? a.currentHighestBid : null,
    minimumNextBid: minimumNextBid(a as AuctionState),
    bidCount: a.bidCount || 0,
    bidderCount: a.bidderSeq || 0,
    startsAt: new Date(a.startsAt).toISOString(),
    endsAt: new Date(a.endsAt).toISOString(),
    originalEndsAt: a.originalEndsAt ? new Date(a.originalEndsAt).toISOString() : null,
    extensionCount: a.extensionCount || 0,
    autoExtend: a.autoExtend ? { enabled: !!a.autoExtend.enabled, windowSeconds: a.autoExtend.windowSeconds, extendSeconds: a.autoExtend.extendSeconds } : null,
    directOffersEnabled: !!a.directOffersEnabled,
    requireVerification: a.requireVerification !== false,
    terms: a.terms || "",
    hasReserve,
    reserveMet: hasReserve && a.bidCount > 0 ? a.currentHighestBid >= a.reservePrice : null,
    version: a.version || 0,
  };
}

export type PublicAuction = ReturnType<typeof publicAuction>;

export const AUCTION_STATUS_LABEL: Record<AuctionStatus, string> = {
  DRAFT: "Draft", SCHEDULED: "Starts soon", ACTIVE: "Live", PAUSED: "Paused", ENDED: "Bidding closed",
  PENDING_SALE: "Sale pending", SOLD: "Sold", UNSOLD: "Not sold", CANCELLED: "Cancelled",
};

/** Maps statuses written by the earlier draft (lowercase) onto the current set. */
export function legacyStatus(s: string): AuctionStatus {
  const map: Record<string, AuctionStatus> = {
    scheduled: "SCHEDULED", live: "ACTIVE", ended: "ENDED", sold: "SOLD", reserve_not_met: "ENDED", cancelled: "CANCELLED",
  };
  return (AUCTION_STATUSES as readonly string[]).includes(s) ? (s as AuctionStatus) : map[s] || "ENDED";
}
