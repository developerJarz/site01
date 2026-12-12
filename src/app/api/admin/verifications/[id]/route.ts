import { NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { connectToDatabase } from "@/lib/db";
import { AuditLog } from "@/lib/models/AuditLog";
import { User } from "@/lib/models/User";
import { addInternalNote, staffDecide, staffDeleteDocuments, staffDetail, type StaffAction, type StaffActor } from "@/lib/identity/service";
import { ApiError, handle, noStore, objectId, readJson, requireSameOrigin } from "@/lib/http";
import { logActivity } from "@/lib/activity";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

const ACTIONS: StaffAction[] = ["start_review", "return_to_queue", "approve", "reject", "request_resubmission", "suspend", "reinstate"];

async function staff(): Promise<{ actor: StaffActor; session: any } | Response> {
  const gate = await requireAdmin("kyc.manage");
  if (!gate.ok) return gate.response;
  const id = (gate.session.user as { id?: string }).id || "";
  return { actor: { id, role: gate.role, canViewDocuments: gate.can("kyc.documents") }, session: gate.session };
}

/** One application with its history. Opening it with document access is itself audited. */
export const GET = handle(async (req: Request, ctx: Ctx) => {
  const s = await staff();
  if (s instanceof Response) return s;
  const id = objectId((await ctx.params).id, "application");
  const detail = await staffDetail(id, s.actor, req);
  await connectToDatabase();
  const history = await AuditLog.find({ $or: [{ targetType: "verification", targetId: id }, { targetType: "verification_document", "details.verificationId": id }] })
    .sort({ createdAt: -1 }).limit(100).lean();
  const actors = await User.find({ _id: { $in: history.map((h) => h.actorId).filter((x): x is NonNullable<typeof x> => !!x) } }).select("name").lean();
  const names = new Map(actors.map((a) => [String(a._id), a.name]));
  return NextResponse.json({
    ...detail,
    canViewDocuments: s.actor.canViewDocuments,
    history: history.map((h) => ({ action: h.action, at: h.createdAt, actor: h.actorId ? names.get(String(h.actorId)) || "Staff" : h.actorRole === "buyer" ? "Applicant" : "System", details: h.details })),
  }, { headers: noStore });
});

/** `{ action, reason?, note?, phoneVerified? }`, `{ note }` alone to add a note, or `{ deleteDocuments: true, reason }`. */
export const POST = handle(async (req: Request, ctx: Ctx) => {
  requireSameOrigin(req);
  const s = await staff();
  if (s instanceof Response) return s;
  const id = objectId((await ctx.params).id, "application");
  const body = await readJson(req);
  const reason = typeof body.reason === "string" ? body.reason : "";
  const note = typeof body.note === "string" ? body.note : "";

  if (body.deleteDocuments === true) {
    if (!s.actor.canViewDocuments) throw new ApiError("Your role can't delete identity documents.", 403);
    const deleted = await staffDeleteDocuments(id, s.actor, reason);
    await logActivity(s.session, { action: "user.kyc_documents_deleted", summary: `Deleted ${deleted} identity document image(s)`, targetId: id }, req);
    return NextResponse.json({ deleted }, { headers: noStore });
  }
  if (!body.action) {
    await addInternalNote(id, s.actor, note, req);
    return NextResponse.json({ ok: true }, { headers: noStore });
  }
  const action = body.action as StaffAction;
  if (!ACTIONS.includes(action)) throw new ApiError("Unknown action.");
  // Opening the images is part of reviewing; deciding without being able to see them isn't allowed.
  if (["approve", "reinstate"].includes(action) && !s.actor.canViewDocuments) throw new ApiError("Only staff who can open the documents may approve.", 403);
  const v = await staffDecide(id, s.actor, action, { reason, note, phoneVerified: body.phoneVerified === true }, req);
  await logActivity(s.session, { action: `user.kyc_${action}`, summary: `Buyer verification: ${action.replace(/_/g, " ")}`, targetId: String(v.userId) }, req);
  return NextResponse.json({ status: v.status }, { headers: noStore });
});
