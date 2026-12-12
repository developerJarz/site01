import "server-only";
import { Types } from "mongoose";
import { connectToDatabase } from "./db";
import { Notification, type NotificationType } from "./models/Notification";
import { User } from "./models/User";
import { sendTransactionalEmail } from "./email";

export interface NotifyInput {
  type: NotificationType;
  title: string;
  body?: string;
  link?: string;
  /** Replace an unread notification with the same key instead of stacking ("You were outbid" ×5). */
  dedupeKey?: string;
  /** Also send an email (for results and decisions, not for every bid). */
  email?: boolean;
}

const SITE = () => (process.env.NEXTAUTH_URL || process.env.APP_BASE_URL || "https://carhat.bd").replace(/\/$/, "");

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function emailHtml(n: NotifyInput) {
  const link = n.link ? `${SITE()}${n.link.startsWith("/") ? n.link : `/${n.link}`}` : SITE();
  return `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:12px">
<h2 style="color:#0e6aa8;margin:0 0 12px">${escapeHtml(n.title)}</h2>
<p style="color:#334155;line-height:1.5">${escapeHtml(n.body || "")}</p>
<p><a href="${escapeHtml(link)}" style="display:inline-block;background:#0e6aa8;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none">Open CarHat</a></p>
<p style="color:#94a3b8;font-size:12px">You get this because of activity on your CarHat.bd account.</p></div>`;
}

/**
 * Creates in-app notifications (and optional emails). Never throws: a failed notification must not
 * undo the bid or decision that caused it.
 */
export async function notify(userIds: (string | Types.ObjectId | null | undefined)[], n: NotifyInput) {
  const ids = [...new Set(userIds.filter(Boolean).map(String))];
  if (!ids.length) return;
  try {
    await connectToDatabase();
    if (n.dedupeKey) {
      await Notification.deleteMany({ userId: { $in: ids }, dedupeKey: n.dedupeKey, readAt: null });
    }
    await Notification.insertMany(
      ids.map((userId) => ({
        userId,
        type: n.type,
        title: n.title.slice(0, 160),
        body: (n.body || "").slice(0, 500),
        link: n.link || "",
        dedupeKey: n.dedupeKey,
      }))
    );
    if (n.email) {
      const users = await User.find({ _id: { $in: ids }, status: { $ne: "suspended" } }).select("email").lean();
      await Promise.allSettled(users.filter((u) => u.email).map((u) => sendTransactionalEmail(u.email, n.title, emailHtml(n))));
    }
  } catch (error) {
    console.error("Couldn't create notifications:", error);
  }
}
