import "server-only";
import type { ClientSession } from "mongoose";
import { connectToDatabase } from "./db";
import { AuditLog, type IAuditLog } from "./models/AuditLog";
import { hashIp } from "./identity/crypto";
import { clientIp } from "./api-error";

export interface AuditEntry {
  actorId?: string | null;
  actorRole?: string;
  action: string;
  targetType: IAuditLog["targetType"];
  targetId: string;
  subjectUserId?: string | null;
  details?: Record<string, unknown>;
  req?: Request;
}

/**
 * Writes an audit entry. Inside a transaction, pass `session` so the entry commits (or rolls back)
 * with the change it records. Outside one, failures propagate: security-relevant actions such as
 * opening an identity document must not happen without their audit record.
 */
export async function audit(entry: AuditEntry, session?: ClientSession) {
  await connectToDatabase();
  const doc = {
    actorId: entry.actorId || null,
    actorRole: entry.actorRole || "",
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    subjectUserId: entry.subjectUserId || null,
    details: entry.details || {},
    ipHash: entry.req ? hashIp(clientIp(entry.req)) : "",
  };
  await AuditLog.create([doc], session ? { session } : {});
}
