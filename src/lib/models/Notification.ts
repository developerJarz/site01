import mongoose, { Schema, Model, Types } from "mongoose";
import "./User";

export const NOTIFICATION_TYPES = [
  "OUTBID", "BID_PLACED", "AUCTION_EXTENDED", "AUCTION_WON", "AUCTION_LOST", "AUCTION_CLOSED", "AUCTION_STARTED",
  "SALE_ACCEPTED", "SALE_DECLINED", "OFFER_RECEIVED", "COUNTER_OFFER", "OFFER_ACCEPTED", "OFFER_REJECTED", "OFFER_EXPIRED",
  "VERIFICATION_APPROVED", "VERIFICATION_REJECTED", "VERIFICATION_RESUBMIT", "VERIFICATION_SUSPENDED", "VERIFICATION_EXPIRED",
  "AUCTION_CANCELLED", "AUCTION_PAUSED",
] as const;
export type NotificationType = (typeof NOTIFICATION_TYPES)[number];

/** In-app notification. Carries only what its own recipient may see. Kept 180 days. */
export interface INotification {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  type: NotificationType;
  title: string;
  body: string;
  link: string;
  /** Collapses repeats: a newer notification with the same key replaces an unread older one. */
  dedupeKey?: string;
  readAt?: Date | null;
  createdAt: Date;
}

const NotificationSchema = new Schema<INotification>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    title: { type: String, required: true, maxlength: 160 },
    body: { type: String, default: "", maxlength: 500 },
    link: { type: String, default: "" },
    dedupeKey: { type: String },
    readAt: { type: Date, default: null },
  },
  { timestamps: { createdAt: true, updatedAt: false } }
);
NotificationSchema.index({ userId: 1, createdAt: -1 });
NotificationSchema.index({ userId: 1, readAt: 1 });
NotificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: 180 * 86400 });

export const Notification: Model<INotification> =
  (mongoose.models.Notification as Model<INotification>) || mongoose.model<INotification>("Notification", NotificationSchema);
