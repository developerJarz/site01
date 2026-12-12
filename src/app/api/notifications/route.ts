import { NextResponse } from "next/server";
import { connectToDatabase } from "@/lib/db";
import { Notification } from "@/lib/models/Notification";
import { handle, noStore, readJson, requireSameOrigin, requireUser } from "@/lib/http";

export const dynamic = "force-dynamic";

/** The signed-in user's notifications. `?count=1` returns only the unread count (for the bell). */
export const GET = handle(async (req: Request) => {
  const user = await requireUser();
  await connectToDatabase();
  const unread = await Notification.countDocuments({ userId: user.id, readAt: null });
  if (new URL(req.url).searchParams.get("count") === "1") return NextResponse.json({ unread }, { headers: noStore });
  const items = await Notification.find({ userId: user.id }).sort({ createdAt: -1 }).limit(40).select("type title body link readAt createdAt").lean();
  return NextResponse.json({ unread, items: items.map((n) => ({ ...n, _id: String(n._id) })) }, { headers: noStore });
});

/** `{ all: true }` or `{ ids: [...] }` marks notifications read. */
export const PATCH = handle(async (req: Request) => {
  requireSameOrigin(req);
  const user = await requireUser();
  const body = await readJson(req);
  await connectToDatabase();
  const ids = Array.isArray(body.ids) ? body.ids.filter((id): id is string => typeof id === "string" && /^[a-f0-9]{24}$/i.test(id)).slice(0, 100) : [];
  const filter = body.all === true ? { userId: user.id, readAt: null } : { userId: user.id, _id: { $in: ids }, readAt: null };
  await Notification.updateMany(filter, { $set: { readAt: new Date() } });
  return NextResponse.json({ ok: true }, { headers: noStore });
});
