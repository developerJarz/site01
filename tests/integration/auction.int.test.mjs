// End-to-end checks of the bidding engine against a throwaway in-memory MongoDB replica set
// (transactions need a replica set). Run with `npm run test:integration`. These tests never read
// .env and refuse to run against anything but a local server.
import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { MongoMemoryReplSet } from "mongodb-memory-server";

let replSet;
let svc, views, M;

const day = 86_400_000;
const key = () => randomBytes(12).toString("hex");

before(async () => {
  replSet = await MongoMemoryReplSet.create({ replSet: { count: 1, storageEngine: "wiredTiger" } });
  const uri = replSet.getUri("carhat_test");
  assert.match(uri, /^mongodb:\/\/(127\.0\.0\.1|localhost)[:/]/, "integration tests only run against a local in-memory server");
  process.env.MONGODB_URI = uri;
  process.env.IDENTITY_ENCRYPTION_KEY = randomBytes(32).toString("base64");
  process.env.IDENTITY_HASH_KEY = randomBytes(32).toString("base64");
  for (const k of ["SMTP_HOST", "SMTP_USER", "SMTP_PASS", "BREVO_API_KEY"]) delete process.env[k];

  svc = await import("../../src/lib/auction/service.ts");
  views = await import("../../src/lib/auction/views.ts");
  const { connectToDatabase } = await import("../../src/lib/db.ts");
  const mongoose = (await connectToDatabase()).default ?? (await import("mongoose")).default;
  M = {
    User: (await import("../../src/lib/models/User.ts")).User,
    Listing: (await import("../../src/lib/models/Listing.ts")).Listing,
    Auction: (await import("../../src/lib/models/Auction.ts")).Auction,
    Bid: (await import("../../src/lib/models/Bid.ts")).Bid,
    Offer: (await import("../../src/lib/models/AuctionOffer.ts")).AuctionOffer,
    Event: (await import("../../src/lib/models/AuctionEvent.ts")).AuctionEvent,
    Verification: (await import("../../src/lib/models/BidderVerification.ts")).BidderVerification,
    Notification: (await import("../../src/lib/models/Notification.ts")).Notification,
    Deal: (await import("../../src/lib/models/DealRoom.ts")).DealRoom,
    mongoose,
  };
  // Build every unique index before the concurrency tests rely on them.
  await Promise.all(Object.values(M).filter((m) => m?.syncIndexes).map((m) => m.syncIndexes()));
});

after(async () => {
  await M?.mongoose?.disconnect().catch(() => {});
  await replSet?.stop();
});

let n = 0;
async function user(opts = {}) {
  n++;
  const u = await M.User.create({ name: `User ${n}`, email: `u${n}-${key()}@test.local`, password: "x", role: "buyer", phone: "01712345678", ...opts });
  return String(u._id);
}
async function verified(userId, status = "APPROVED") {
  await M.Verification.create({ userId, status, expiresAt: new Date(Date.now() + 365 * day), phone: "01812345678" });
}
async function listing(sellerId, price = 2_500_000) {
  const l = await M.Listing.create({
    title: `Test car ${key()}`, slug: `test-car-${key()}`, make: "Toyota", model: "Axio", year: 2018, price, mileage: 50_000, fuelType: "petrol", transmission: "automatic",
    condition: "used", bodyType: "sedan", engineSize: 1500, color: "White", location: "Dhaka", description: "A test car for integration tests.",
    images: [], sellerId, status: "active",
  });
  return String(l._id);
}
const seller = (id) => ({ id, role: "seller", isStaff: false });
async function auction(sellerId, overrides = {}) {
  const listingId = await listing(sellerId);
  const a = await svc.createAuction(listingId, seller(sellerId), {
    startingPrice: 2_000_000, minIncrement: 10_000, reservePrice: 2_300_000,
    endsAt: new Date(Date.now() + 2 * day).toISOString(), ...overrides,
  });
  return { auctionId: String(a._id), listingId };
}
const bid = (auctionId, userId, amount, k = key()) => svc.placeBid({ auctionId, userId, amount, idempotencyKey: k, contactConsent: false, ip: "203.0.113.9" });
const code = async (p) => { try { await p; return "OK"; } catch (e) { return e.code || e.message; } };

test("auction creation: starts live, one open auction per car, only the owner can create it", async () => {
  const s = await user({ role: "seller" });
  const other = await user();
  const { auctionId, listingId } = await auction(s);
  const a = await M.Auction.findById(auctionId).lean();
  assert.equal(a.status, "ACTIVE");
  assert.equal(a.open, true);
  assert.equal((await M.Listing.findById(listingId).lean()).saleType, "auction");
  assert.equal(await code(svc.createAuction(listingId, seller(s), { startingPrice: 2_000_000, minIncrement: 10_000, endsAt: new Date(Date.now() + day).toISOString() })), "This car already has bidding set up.");
  assert.equal(await code(svc.createAuction(listingId, seller(other), { startingPrice: 2_000_000, minIncrement: 10_000, endsAt: new Date(Date.now() + day).toISOString() })), "You can only set up bidding on your own car.");
});

test("bids: verification, self-bidding and minimums are enforced on the server", async () => {
  const s = await user({ role: "seller" });
  const b1 = await user();
  const unverified = await user();
  const pending = await user();
  await verified(b1);
  await verified(pending, "PENDING");
  const { auctionId } = await auction(s);

  assert.equal(await code(bid(auctionId, unverified, 2_000_000)), "VERIFICATION_REQUIRED");
  assert.equal(await code(bid(auctionId, pending, 2_000_000)), "VERIFICATION_REQUIRED");
  assert.equal(await code(bid(auctionId, s, 2_000_000)), "SELF_BID");
  assert.equal(await code(bid(auctionId, b1, 1_999_999)), "BELOW_MINIMUM");
  const r = await bid(auctionId, b1, 2_000_000);
  assert.equal(r.bid.amount, 2_000_000);
  assert.equal(r.bid.bidderLabel, "Bidder 1");
  assert.equal(await code(bid(auctionId, b1, 2_005_000)), "BELOW_MINIMUM", "next bid must add the increment");
  assert.equal(await code(bid(auctionId, b1, "2010000")), "OK");
  const a = await M.Auction.findById(auctionId).lean();
  assert.equal(a.bidCount, 2);
  assert.equal(a.bidderSeq, 1, "same bidder keeps one label");
});

test("a suspended account can't bid even with an approved verification", async () => {
  const s = await user({ role: "seller" });
  const b = await user({ status: "suspended" });
  await verified(b);
  const { auctionId } = await auction(s);
  assert.equal(await code(bid(auctionId, b, 2_000_000)), "ACCOUNT_SUSPENDED");
});

test("duplicate requests: the same idempotency key returns the original bid and changes nothing", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s);
  const k = key();
  const results = await Promise.all(Array.from({ length: 5 }, () => bid(auctionId, b, 2_000_000, k).catch((e) => e)));
  const ok = results.filter((r) => r?.bid);
  assert.equal(ok.length, 5, "every retry gets an answer");
  assert.equal(new Set(ok.map((r) => String(r.bid._id))).size, 1, "all point at one bid");
  assert.equal(await M.Bid.countDocuments({ auctionId }), 1);
  assert.equal((await M.Auction.findById(auctionId).lean()).bidCount, 1);
});

test("simultaneous bids: state stays consistent and only one bid of an amount wins", async () => {
  const s = await user({ role: "seller" });
  const bidders = await Promise.all(Array.from({ length: 8 }, () => user()));
  await Promise.all(bidders.map((b) => verified(b)));
  const { auctionId } = await auction(s);

  // Everyone races for the same opening amount: exactly one can succeed.
  const same = await Promise.all(bidders.map((b) => bid(auctionId, b, 2_000_000).then(() => "OK", (e) => e.code)));
  assert.equal(same.filter((x) => x === "OK").length, 1);

  // Then everyone bids a different higher amount at the same time.
  const amounts = bidders.map((_, i) => 2_100_000 + i * 20_000);
  await Promise.all(bidders.map((b, i) => bid(auctionId, b, amounts[i]).catch(() => null)));

  const a = await M.Auction.findById(auctionId).lean();
  const bids = await M.Bid.find({ auctionId }).sort({ amount: -1 }).lean();
  assert.equal(a.bidCount, bids.length, "counter matches stored bids");
  assert.equal(a.currentHighestBid, bids[0].amount, "highest bid matches the top stored bid");
  assert.equal(String(a.highestBidId), String(bids[0]._id));
  assert.equal(bids.filter((b) => b.status === "LEADING").length, 1, "exactly one leader");
  for (let i = 1; i < bids.length; i++) assert.ok(bids[i - 1].amount - bids[i].amount >= 10_000 || bids[i].status === "OUTBID");
  // Bids are accepted in increasing order only.
  const chrono = [...bids].sort((x, y) => x.createdAt - y.createdAt);
  for (let i = 1; i < chrono.length; i++) assert.ok(chrono[i].amount >= chrono[i - 1].amount + 10_000, "each accepted bid beat the previous by the increment");
});

test("automatic extension: a late bid pushes the end time and records the extension", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s);
  const end = new Date(Date.now() + 60_000);
  await M.Auction.updateOne({ _id: auctionId }, { $set: { endsAt: end } });
  const r = await bid(auctionId, b, 2_000_000);
  assert.equal(r.extended, true);
  const a = await M.Auction.findById(auctionId).lean();
  assert.equal(a.endsAt.getTime(), end.getTime() + 120_000);
  assert.equal(a.extensionCount, 1);
  assert.equal(await M.Event.countDocuments({ auctionId, type: "EXTENDED" }), 1);
});

test("expiry: no bids after the end time, even before the sweep has run", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s);
  await M.Auction.updateOne({ _id: auctionId }, { $set: { endsAt: new Date(Date.now() - 1000) } });
  assert.equal(await code(bid(auctionId, b, 2_000_000)), "CLOSED");
  assert.equal((await M.Auction.findById(auctionId).lean()).status, "UNSOLD", "closed with no bids → unsold");
});

test("reserve privacy: the public view never includes the reserve amount or bidder identities", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s, { reservePrice: 2_345_000 });
  await bid(auctionId, b, 2_000_000);
  const view = await views.liveAuctionView(auctionId, null);
  const json = JSON.stringify(view);
  assert.equal(json.includes("2345000"), false);
  assert.equal(json.includes(b), false, "bidder account id is not exposed");
  assert.equal(json.includes(s), false, "seller account id is not exposed");
  assert.equal(view.auction.reserveMet, false);
});

test("seller protection: settings lock after the first bid and the seller can't cancel then", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s);
  await svc.updateAuctionConfig(auctionId, seller(s), { startingPrice: 1_900_000, minIncrement: 10_000, endsAt: new Date(Date.now() + 3 * day).toISOString() });
  assert.equal((await M.Auction.findById(auctionId).lean()).startingPrice, 1_900_000, "editable before bids");
  await bid(auctionId, b, 1_900_000);
  assert.equal(await code(svc.updateAuctionConfig(auctionId, seller(s), { startingPrice: 100_000, minIncrement: 10_000, endsAt: new Date(Date.now() + 3 * day).toISOString() })), "LOCKED");
  assert.equal(await code(svc.cancelAuction(auctionId, seller(s), "changed my mind")), "LOCKED");
  const other = await user({ role: "seller" });
  assert.equal(await code(svc.updateAuctionConfig(auctionId, seller(other), {})), "Only the seller can change this auction.");
});

test("settlement: closing runs exactly once, winner and losers are recorded and notified, nothing is sold yet", async () => {
  const s = await user({ role: "seller" });
  const [w, l] = [await user(), await user()];
  await Promise.all([verified(w), verified(l)]);
  const { auctionId } = await auction(s, { reservePrice: 2_000_000 });
  await bid(auctionId, l, 2_000_000);
  await bid(auctionId, w, 2_050_000);
  await M.Auction.updateOne({ _id: auctionId }, { $set: { endsAt: new Date(Date.now() - 1000) } });

  const closed = await Promise.all(Array.from({ length: 6 }, () => svc.closeAuction(auctionId)));
  assert.equal(closed.filter(Boolean).length, 1, "only one caller settles");
  const a = await M.Auction.findById(auctionId).lean();
  assert.equal(a.status, "ENDED");
  assert.equal(a.result.outcome, "RESERVE_MET");
  assert.equal(a.result.amount, 2_050_000);
  assert.ok(a.result.decisionDueAt > new Date());
  assert.equal((await M.Bid.findOne({ auctionId, bidderId: w }).sort({ amount: -1 }).lean()).status, "WON");
  assert.equal((await M.Bid.findOne({ auctionId, bidderId: l }).lean()).status, "LOST");
  assert.equal(await M.Notification.countDocuments({ userId: w, type: "AUCTION_WON" }), 1);
  assert.equal(await M.Notification.countDocuments({ userId: l, type: "AUCTION_LOST" }), 1);
  assert.equal(await M.Notification.countDocuments({ userId: s, type: "AUCTION_CLOSED" }), 1);
  assert.equal(await M.Deal.countDocuments({ listingId: a.listingId }), 0, "a winning bid is not a sale");

  const other = await user({ role: "seller" });
  assert.equal(await code(svc.acceptWinningBid(auctionId, other)), "Only the seller can accept bids.");
  const { dealId } = await svc.acceptWinningBid(auctionId, s);
  assert.ok(dealId);
  const after = await M.Auction.findById(auctionId).lean();
  assert.equal(after.status, "PENDING_SALE");
  assert.equal(String(after.sale.buyerId), w);
  assert.equal(await code(svc.acceptWinningBid(auctionId, s)), "There's no closed bidding result to accept.");
  await svc.finishSale(dealId, true);
  assert.equal((await M.Auction.findById(auctionId).lean()).status, "SOLD");
  assert.equal((await M.Listing.findById(a.listingId).lean()).status, "sold");
});

test("counteroffers: the seller counters a bid below reserve, the buyer accepts, the bid history is untouched", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s, { reservePrice: 2_400_000 });
  const placed = await bid(auctionId, b, 2_300_000);
  await M.Auction.updateOne({ _id: auctionId }, { $set: { endsAt: new Date(Date.now() - 1000) } });
  await svc.closeAuction(auctionId);
  assert.equal((await M.Auction.findById(auctionId).lean()).result.outcome, "RESERVE_NOT_MET");

  assert.equal(await code(svc.makeCounterOffer({ sellerId: s, auctionId, bidId: String(placed.bid._id), amount: 2_200_000, message: "", idempotencyKey: key() })),
    "A counteroffer must be higher than ৳23,00,000. To take that price, accept it instead.");
  const offer = await svc.makeCounterOffer({ sellerId: s, auctionId, bidId: String(placed.bid._id), amount: 2_400_000, message: "Meet me at reserve", idempotencyKey: key() });
  assert.equal(offer.status, "PENDING");
  assert.equal(await code(svc.respondToOffer(String(offer._id), s, "accept")), "You can't answer your own offer.");
  const stranger = await user();
  assert.equal(await code(svc.respondToOffer(String(offer._id), stranger, "accept")), "Offer not found.");

  const res = await svc.respondToOffer(String(offer._id), b, "accept");
  assert.equal(res.status, "ACCEPTED");
  const a = await M.Auction.findById(auctionId).lean();
  assert.equal(a.status, "PENDING_SALE");
  assert.equal(a.sale.amount, 2_400_000);
  const original = await M.Bid.findById(placed.bid._id).lean();
  assert.equal(original.amount, 2_300_000, "original bid amount unchanged");
  assert.equal(await code(svc.respondToOffer(String(offer._id), b, "accept")), "This offer is no longer open.");
});

test("counteroffers expire and direct offers can't be accepted while bidding is live with bids", async () => {
  const s = await user({ role: "seller" });
  const [b1, b2] = [await user(), await user()];
  await Promise.all([verified(b1), verified(b2)]);
  const { auctionId } = await auction(s, { directOffersEnabled: true });
  const offer = await svc.makeDirectOffer({ auctionId, buyerId: b1, amount: 2_200_000, message: "", idempotencyKey: key() });
  await bid(auctionId, b2, 2_000_000);
  assert.equal(await code(svc.respondToOffer(String(offer._id), s, "accept")), "LIVE_WITH_BIDS");

  await M.Offer.updateOne({ _id: offer._id }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
  const swept = await svc.sweepAuctions();
  assert.ok(swept.expiredOffers >= 1);
  assert.equal((await M.Offer.findById(offer._id).lean()).status, "EXPIRED");
  assert.equal(await code(svc.respondToOffer(String(offer._id), s, "accept")), "This offer is no longer open.");
});

test("bid history is permanent: the application refuses to delete bids", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s);
  await bid(auctionId, b, 2_000_000);
  await assert.rejects(M.Bid.deleteMany({ auctionId }), /permanent/);
  assert.equal(await M.Bid.countDocuments({ auctionId }), 1);
});

test("sweep: undecided results close unsold after the decision deadline", async () => {
  const s = await user({ role: "seller" });
  const b = await user();
  await verified(b);
  const { auctionId } = await auction(s, { reservePrice: null });
  await bid(auctionId, b, 2_000_000);
  await M.Auction.updateOne({ _id: auctionId }, { $set: { endsAt: new Date(Date.now() - 1000) } });
  await svc.closeAuction(auctionId);
  await M.Auction.updateOne({ _id: auctionId }, { $set: { "result.decisionDueAt": new Date(Date.now() - 1000) } });
  const r = await svc.sweepAuctions();
  assert.ok(r.expiredDecisions >= 1);
  assert.equal((await M.Auction.findById(auctionId).lean()).status, "UNSOLD");
  assert.equal(await M.Notification.countDocuments({ userId: b, type: "SALE_DECLINED" }), 1);
});
