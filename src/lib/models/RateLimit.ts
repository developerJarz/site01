import mongoose, { Schema, Model } from "mongoose";

/** Fixed-window counters shared by every serverless instance. Each window document expires itself. */
export interface IRateLimit {
  key: string;
  count: number;
  expiresAt: Date;
}

const RateLimitSchema = new Schema<IRateLimit>({
  key: { type: String, required: true, unique: true },
  count: { type: Number, default: 0 },
  expiresAt: { type: Date, required: true },
});
RateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export const RateLimit: Model<IRateLimit> =
  (mongoose.models.RateLimit as Model<IRateLimit>) || mongoose.model<IRateLimit>("RateLimit", RateLimitSchema);
