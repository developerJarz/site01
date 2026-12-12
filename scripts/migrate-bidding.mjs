// One-off migration for data written by the earlier bidding/NID draft. Safe to re-run.
//
//   npm run migrate:bidding            → dry run: prints what would change, writes nothing
//   npm run migrate:bidding -- --apply → applies the changes
//
// What it does:
//  1. Auctions: maps old lowercase statuses (live, ended, …) to the new ones, fills open /
//     originalEndsAt / bidCount / version, and renames totalBids → bidCount.
//  2. Bids: maps old statuses, renames bidderMasked → bidderLabel, gives legacy bids an
//     idempotency key so the new unique index can be built.
//  3. Users: removes the draft's plaintext identity fields (nidNumber, nidFront, nidBack, selfie,
//     dateOfBirth, identityStatus, canBid, bidderNumber, …). Anyone the draft had "approved" must
//     verify again through /account/verification, because their number was never encrypted.
//  4. The old verificationrequests collection is reported, not deleted: review and drop it by hand
//     once you're sure, because it holds plaintext NID numbers and document links.
import mongoose from "mongoose";

const apply = process.argv.includes("--apply");
const uri = (process.env.MONGODB_URI || "").trim().replace(/([?&])(retryWrites|w|appName)=[^&]*&?/gi, "$1").replace(/[?&]$/, "");
if (!uri) {
  console.error("MONGODB_URI is not set.");
  process.exit(1);
}

const AUCTION = { scheduled: "SCHEDULED", live: "ACTIVE", ended: "ENDED", sold: "SOLD", reserve_not_met: "ENDED", cancelled: "CANCELLED" };
const BID = { valid: "LEADING", winning: "WON", outbid: "OUTBID", accepted: "ACCEPTED", rejected: "DECLINED" };
const OPEN = ["DRAFT", "SCHEDULED", "ACTIVE", "PAUSED", "ENDED", "PENDING_SALE"];
const USER_FIELDS = ["identityStatus", "nidNumber", "dateOfBirth", "nidFront", "nidBack", "selfie", "identityVerifiedAt", "identityRejectionReason", "canBid", "canSell", "bidderNumber"];

await mongoose.connect(uri, { serverSelectionTimeoutMS: 15000 });
const db = mongoose.connection.db;
console.log(apply ? "APPLYING changes" : "DRY RUN (nothing is written; add --apply to make changes)");

// 1. Auctions
const auctions = await db.collection("auctions").find({ status: { $in: Object.keys(AUCTION) } }).toArray();
console.log(`Auctions with old statuses: ${auctions.length}`);
for (const a of auctions) {
  let status = AUCTION[a.status];
  // A "live" auction that is already past its end time is closed by the app on first view.
  const set = {
    status,
    open: OPEN.includes(status),
    originalEndsAt: a.originalEndsAt || a.endsAt,
    bidCount: a.bidCount ?? a.totalBids ?? 0,
    bidderSeq: a.bidderSeq ?? 0,
    version: a.version ?? 0,
    extensionCount: a.extensionCount ?? 0,
    autoExtend: a.autoExtend || { enabled: true, windowSeconds: 120, extendSeconds: 120, maxExtensions: 20 },
    requireVerification: a.requireVerification ?? true,
    directOffersEnabled: a.directOffersEnabled ?? false,
    askingPriceAtStart: a.askingPriceAtStart ?? 0,
    terms: a.terms ?? "",
  };
  if (!a.bidCount && !a.totalBids) set.currentHighestBid = 0;
  console.log(`  ${a._id}: ${a.status} → ${status}`);
  if (apply) await db.collection("auctions").updateOne({ _id: a._id }, { $set: set, $unset: { totalBids: "", antiSnipingTriggered: "", buyNowPrice: "" } });
}

// Two open auctions on one listing would block the new unique index.
const dupes = await db.collection("auctions").aggregate([{ $match: { open: true } }, { $group: { _id: "$listingId", n: { $sum: 1 }, ids: { $push: "$_id" } } }, { $match: { n: { $gt: 1 } } }]).toArray();
if (dupes.length) console.warn(`  ⚠ ${dupes.length} listing(s) have more than one open auction: ${dupes.map((d) => d.ids.join("/")).join(", ")}. Cancel the extras before deploying.`);

// 2. Bids
const bids = await db.collection("bids").find({ $or: [{ status: { $in: Object.keys(BID) } }, { bidderLabel: { $exists: false } }, { idempotencyKey: { $exists: false } }] }).toArray();
console.log(`Bids needing changes: ${bids.length}`);
for (const b of bids) {
  const set = {
    status: BID[b.status] || b.status,
    bidderLabel: b.bidderLabel || b.bidderMasked || "Bidder",
    idempotencyKey: b.idempotencyKey || `legacy-${b._id}`,
    previousHighest: b.previousHighest ?? 0,
    extendedAuction: b.extendedAuction ?? false,
  };
  if (apply) await db.collection("bids").updateOne({ _id: b._id }, { $set: set, $unset: { bidderMasked: "", contactWhatsApp: "", preferredContactTime: "", messageToSeller: "" } });
}
const sameAmount = await db.collection("bids").aggregate([{ $group: { _id: { a: "$auctionId", amt: "$amount" }, n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]).toArray();
if (sameAmount.length) console.warn(`  ⚠ ${sameAmount.length} auction(s) have two bids with the same amount; the unique index "one_bid_per_amount" won't build until one is removed.`);

// 3. Users
const userFilter = { $or: USER_FIELDS.map((f) => ({ [f]: { $exists: true } })) };
const users = await db.collection("users").countDocuments(userFilter);
const approved = await db.collection("users").countDocuments({ identityStatus: "approved" });
console.log(`Users with draft identity fields: ${users} (draft-"approved": ${approved}; they must verify again)`);
if (apply && users) await db.collection("users").updateMany(userFilter, { $unset: Object.fromEntries(USER_FIELDS.map((f) => [f, ""])) });

// 4. Old verification requests
const vr = await db.listCollections({ name: "verificationrequests" }).toArray();
if (vr.length) {
  const count = await db.collection("verificationrequests").countDocuments();
  console.warn(`verificationrequests: ${count} record(s) from the draft, holding plaintext NID numbers and document links. Not touched. Delete the Cloudinary files they reference and drop the collection when you're ready.`);
}

await mongoose.disconnect();
console.log("Done.");
