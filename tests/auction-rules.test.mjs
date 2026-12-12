import test from "node:test";
import assert from "node:assert/strict";
import {
  parseAuctionConfig, validateBid, minimumNextBid, extensionFor, effectiveStatus, settlementOutcome, statusAfterClose,
  publicAuction, legacyStatus, AuctionRuleError,
} from "../src/lib/auction/rules.ts";
import { fraudSignals } from "../src/lib/auction/fraud.ts";

const now = new Date("2026-11-25T12:00:00Z");
const hours = (h) => new Date(now.getTime() + h * 3600_000);
const valid = { startingPrice: 2_000_000, minIncrement: 10_000, reservePrice: 2_300_000, startsAt: now.toISOString(), endsAt: hours(48).toISOString() };

test("auction creation: valid settings are normalised and defaults applied", () => {
  const cfg = parseAuctionConfig({ ...valid, startingPrice: "20,00,000", extra: "ignored" }, now, 2_500_000);
  assert.equal(cfg.startingPrice, 2_000_000);
  assert.equal(cfg.reservePrice, 2_300_000);
  assert.equal(cfg.requireVerification, true, "verified bidders by default");
  assert.equal(cfg.autoExtend.enabled, true);
  assert.equal(cfg.autoExtend.windowSeconds, 120);
  assert.equal("extra" in cfg, false);
});

test("auction creation: start in the past means start now; bad prices and durations are refused", () => {
  assert.deepEqual(parseAuctionConfig({ ...valid, startsAt: hours(-5).toISOString() }, now).startsAt, now);
  const bad = [
    { ...valid, startingPrice: 500 },
    { ...valid, minIncrement: 10 },
    { ...valid, reservePrice: 1_000_000 },
    { ...valid, endsAt: hours(0.5).toISOString() },
    { ...valid, endsAt: hours(24 * 31).toISOString() },
    { ...valid, startsAt: hours(24 * 61).toISOString(), endsAt: hours(24 * 62).toISOString() },
    { ...valid, endsAt: "not a date" },
    { ...valid, startingPrice: { $gt: 0 } },
  ];
  for (const body of bad) assert.throws(() => parseAuctionConfig(body, now), AuctionRuleError, JSON.stringify(body));
  assert.throws(() => parseAuctionConfig(valid, now, 1_500_000), /higher than the asking price/);
});

test("auction creation: extension settings are clamped to safe bounds", () => {
  const cfg = parseAuctionConfig({ ...valid, autoExtend: { enabled: true, windowSeconds: 5, extendSeconds: 99999, maxExtensions: 1000 } }, now);
  assert.deepEqual(cfg.autoExtend, { enabled: true, windowSeconds: 30, extendSeconds: 1800, maxExtensions: 50 });
  assert.equal(parseAuctionConfig({ ...valid, autoExtend: { enabled: false } }, now).autoExtend.enabled, false);
});

const live = { status: "ACTIVE", startsAt: hours(-1), endsAt: hours(1), startingPrice: 2_000_000, minIncrement: 10_000, currentHighestBid: 0, bidCount: 0 };
const bidder = { userId: "buyer", sellerId: "seller", accountSuspended: false, verification: { status: "APPROVED", expiresAt: hours(1000) }, requireVerification: true };

test("valid bids: first bid at the starting price, later bids need the increment", () => {
  assert.equal(validateBid(live, bidder, 2_000_000, now), 2_000_000);
  const withBid = { ...live, currentHighestBid: 2_100_000, bidCount: 3 };
  assert.equal(minimumNextBid(withBid), 2_110_000);
  assert.equal(validateBid(withBid, bidder, "2110000", now), 2_110_000);
});

test("invalid bids: below minimum, expired, not started, paused, self-bid, unverified, suspended, malformed", () => {
  const withBid = { ...live, currentHighestBid: 2_100_000, bidCount: 3 };
  const code = (fn) => { try { fn(); } catch (e) { return e.code; } return "ACCEPTED"; };
  assert.equal(code(() => validateBid(withBid, bidder, 2_105_000, now)), "BELOW_MINIMUM");
  assert.equal(code(() => validateBid({ ...live, endsAt: hours(-0.01) }, bidder, 2_000_000, now)), "CLOSED");
  assert.equal(code(() => validateBid({ ...live, status: "SCHEDULED", startsAt: hours(1), endsAt: hours(5) }, bidder, 2_000_000, now)), "NOT_STARTED");
  assert.equal(code(() => validateBid({ ...live, status: "PAUSED" }, bidder, 2_000_000, now)), "PAUSED");
  assert.equal(code(() => validateBid(live, { ...bidder, userId: "seller" }, 2_000_000, now)), "SELF_BID");
  assert.equal(code(() => validateBid(live, { ...bidder, verification: null }, 2_000_000, now)), "VERIFICATION_REQUIRED");
  assert.equal(code(() => validateBid(live, { ...bidder, verification: { status: "PENDING" } }, 2_000_000, now)), "VERIFICATION_REQUIRED");
  assert.equal(code(() => validateBid(live, { ...bidder, verification: { status: "APPROVED", expiresAt: hours(-1) } }, 2_000_000, now)), "VERIFICATION_REQUIRED");
  assert.equal(code(() => validateBid(live, { ...bidder, verification: { status: "SUSPENDED" } }, 2_000_000, now)), "VERIFICATION_REQUIRED");
  assert.equal(code(() => validateBid(live, { ...bidder, accountSuspended: true }, 2_000_000, now)), "ACCOUNT_SUSPENDED");
  for (const amount of [{ $gt: 1 }, [2_000_000], null, "abc", -5, 1e12]) {
    assert.throws(() => validateBid(live, bidder, amount, now), AuctionRuleError, String(amount));
  }
  // When the seller doesn't require verification, an unverified buyer may bid.
  assert.equal(validateBid(live, { ...bidder, verification: null, requireVerification: false }, 2_000_000, now), 2_000_000);
});

test("a scheduled auction becomes live at its start time and ends at its end time", () => {
  const sched = { status: "SCHEDULED", startsAt: hours(-0.1), endsAt: hours(2) };
  assert.equal(effectiveStatus(sched, now), "ACTIVE");
  assert.equal(effectiveStatus({ ...sched, endsAt: hours(-0.01) }, now), "ENDED");
  assert.equal(effectiveStatus({ status: "PAUSED", startsAt: hours(-3), endsAt: hours(-1) }, now), "PAUSED", "paused clock doesn't run out");
  assert.equal(effectiveStatus({ status: "SOLD", startsAt: hours(-3), endsAt: hours(-1) }, now), "SOLD");
});

test("anti-sniping: a bid in the closing window extends from the current end, up to the cap", () => {
  const ae = { enabled: true, windowSeconds: 120, extendSeconds: 120, maxExtensions: 2 };
  const endsAt = new Date(now.getTime() + 90_000);
  assert.deepEqual(extensionFor({ endsAt, autoExtend: ae, extensionCount: 0 }, now), new Date(endsAt.getTime() + 120_000));
  assert.equal(extensionFor({ endsAt: new Date(now.getTime() + 121_000), autoExtend: ae, extensionCount: 0 }, now), null, "outside the window");
  assert.equal(extensionFor({ endsAt, autoExtend: ae, extensionCount: 2 }, now), null, "cap reached");
  assert.equal(extensionFor({ endsAt, autoExtend: { ...ae, enabled: false }, extensionCount: 0 }, now), null, "disabled");
  assert.equal(extensionFor({ endsAt: new Date(now.getTime() - 1), autoExtend: ae }, now), null, "already ended");
});

test("settlement: no bids, below reserve and reserve met lead to the right state", () => {
  assert.equal(settlementOutcome(null, 2_300_000), "NO_BIDS");
  assert.equal(settlementOutcome(2_200_000, 2_300_000), "RESERVE_NOT_MET");
  assert.equal(settlementOutcome(2_300_000, 2_300_000), "RESERVE_MET");
  assert.equal(settlementOutcome(2_000_000, null), "RESERVE_MET");
  assert.equal(statusAfterClose("NO_BIDS"), "UNSOLD");
  // A winning bid is never treated as a completed sale: the seller must review it first.
  assert.equal(statusAfterClose("RESERVE_MET"), "ENDED");
  assert.equal(statusAfterClose("RESERVE_NOT_MET"), "ENDED");
});

test("reserve privacy: the public shape never contains the reserve amount", () => {
  const doc = { _id: "a1", listingId: "l1", status: "ACTIVE", startsAt: hours(-1), endsAt: hours(1), originalEndsAt: hours(1), startingPrice: 2_000_000, minIncrement: 10_000, currentHighestBid: 2_150_000, bidCount: 4, reservePrice: 2_300_000, highestBidderId: "u9", sellerId: "s1", bidderSeq: 3 };
  const pub = publicAuction(doc, now);
  const json = JSON.stringify(pub);
  assert.equal(json.includes("2300000"), false);
  assert.equal("reservePrice" in pub, false);
  assert.equal("highestBidderId" in pub, false);
  assert.equal("sellerId" in pub, false);
  assert.equal(pub.hasReserve, true);
  assert.equal(pub.reserveMet, false);
  assert.equal(pub.minimumNextBid, 2_160_000);
  assert.equal(publicAuction({ ...doc, bidCount: 0, currentHighestBid: 0 }, now).reserveMet, null, "nothing revealed before the first bid");
});

test("statuses written by the earlier draft map onto the new set", () => {
  assert.equal(legacyStatus("live"), "ACTIVE");
  assert.equal(legacyStatus("reserve_not_met"), "ENDED");
  assert.equal(legacyStatus("SOLD"), "SOLD");
});

test("fraud signals flag shared networks, new accounts, big jumps and rapid bidding", () => {
  const t = (s) => new Date(now.getTime() + s * 1000);
  const bids = [
    { bidderId: "a", amount: 100, previousHighest: 0, ipHash: "x", at: t(0), bidderJoinedAt: t(-3600) },
    { bidderId: "b", amount: 200, previousHighest: 100, ipHash: "x", at: t(1) },
    ...[2, 3, 4, 5, 6].map((s, i) => ({ bidderId: "c", amount: 300 + i, previousHighest: 299 + i, ipHash: "y", at: t(s) })),
  ];
  const codes = fraudSignals(bids).map((s) => s.code);
  assert.ok(codes.includes("SHARED_NETWORK"));
  assert.ok(codes.includes("NEW_ACCOUNT"));
  assert.ok(codes.includes("LARGE_JUMP"));
  assert.ok(codes.includes("RAPID_FIRE"));
  assert.deepEqual(fraudSignals([{ bidderId: "a", amount: 100, previousHighest: 90, ipHash: "x", at: t(0), bidderJoinedAt: t(-86400 * 30) }]), []);
});
