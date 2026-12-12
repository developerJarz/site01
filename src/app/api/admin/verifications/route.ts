import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { requireAdmin } from "@/lib/admin-auth";
import { BidderVerification } from "@/lib/models/BidderVerification";
import { User } from "@/lib/models/User";
import { VERIFICATION_STATUSES, DOCUMENT_TYPES } from "@/lib/identity/rules";
import { maskDocumentNumber } from "@/lib/identity/crypto";
import { escapeRegex } from "@/lib/utils";
import { noStore } from "@/lib/http";

export const dynamic = "force-dynamic";

/** Staff queue of buyer identity applications. Lists show only masked document numbers. */
export async function GET(req: Request) {
  const gate = await requireAdmin("kyc.manage");
  if (!gate.ok) return gate.response;
  try {
    const url = new URL(req.url);
    const status = url.searchParams.get("status") || "QUEUE";
    const type = url.searchParams.get("type");
    const q = (url.searchParams.get("q") || "").trim().slice(0, 80);
    const page = Math.max(1, Number(url.searchParams.get("page")) || 1);
    const per = 25;
    await connectToDatabase();

    const filter: Record<string, unknown> = { status: { $ne: "NOT_SUBMITTED" } };
    if (status === "QUEUE") filter.status = { $in: ["PENDING", "UNDER_REVIEW"] };
    else if ((VERIFICATION_STATUSES as readonly string[]).includes(status)) filter.status = status;
    if (type && (DOCUMENT_TYPES as readonly string[]).includes(type)) filter.documentType = type;
    if (q) {
      const rx = new RegExp(escapeRegex(q), "i");
      const users = await User.find({ $or: [{ name: rx }, { email: rx }, { phone: rx }] }).select("_id").limit(200).lean();
      filter.$or = [{ userId: { $in: users.map((u) => u._id) } }, { fullName: rx }, { phone: rx }, ...(/^\d{4}$/.test(q) ? [{ documentNumberLast4: q }] : [])];
    }

    const [rows, total, grouped] = await Promise.all([
      BidderVerification.find(filter).sort(status === "QUEUE" ? { submittedAt: 1 } : { updatedAt: -1 }).skip((page - 1) * per).limit(per)
        .select("userId status documentType fullName documentNumberLast4 phone phoneVerified submittedAt submissionCount reviewerId reviewStartedAt decidedAt expiresAt").lean(),
      BidderVerification.countDocuments(filter),
      BidderVerification.aggregate<{ _id: string; n: number }>([{ $group: { _id: "$status", n: { $sum: 1 } } }]),
    ]);
    const people = await User.find({ _id: { $in: [...rows.map((r) => r.userId), ...rows.map((r) => r.reviewerId).filter((x): x is NonNullable<typeof x> => !!x)] } }).select("name email avatar createdAt").lean();
    const byId = new Map(people.map((p) => [String(p._id), p]));
    const counts = Object.fromEntries(VERIFICATION_STATUSES.map((s) => [s, 0])) as Record<string, number>;
    for (const g of grouped) counts[g._id] = g.n;

    return NextResponse.json({
      items: rows.map((r) => {
        const u = byId.get(String(r.userId));
        return {
          _id: String(r._id), status: r.status, documentType: r.documentType, fullName: r.fullName,
          documentNumberMasked: maskDocumentNumber(r.documentNumberLast4 || ""), phone: r.phone, phoneVerified: r.phoneVerified,
          submittedAt: r.submittedAt, submissionCount: r.submissionCount, decidedAt: r.decidedAt, expiresAt: r.expiresAt,
          reviewer: r.reviewerId ? byId.get(String(r.reviewerId))?.name || "Staff" : null,
          applicant: u ? { name: u.name, email: u.email, avatar: u.avatar, joinedAt: u.createdAt } : null,
        };
      }),
      total, page, pages: Math.max(1, Math.ceil(total / per)), counts,
      canViewDocuments: gate.can("kyc.documents"),
    }, { headers: noStore });
  } catch (error) {
    console.error("Verification list failed:", error);
    return NextResponse.json({ error: "Couldn't load applications." }, { status: 500 });
  }
}
