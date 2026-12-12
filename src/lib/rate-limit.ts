import "server-only";
import { connectToDatabase } from "./db";
import { RateLimit } from "./models/RateLimit";
import { ApiError } from "./api-error";

/**
 * Fixed-window limit stored in MongoDB, so it holds across serverless instances. `key` should name
 * the action and the actor, e.g. `bid:<userId>`. Throws a 429 ApiError when the limit is exceeded.
 */
export async function rateLimit(key: string, limit: number, windowSeconds: number) {
  await connectToDatabase();
  const windowStart = Math.floor(Date.now() / (windowSeconds * 1000));
  const id = `${key}:${windowStart}`;
  const doc = await RateLimit.findOneAndUpdate(
    { key: id },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date((windowStart + 1) * windowSeconds * 1000 + 60_000) } },
    { upsert: true, new: true }
  ).lean();
  if ((doc?.count || 0) > limit) {
    throw new ApiError("Too many attempts. Wait a moment and try again.", 429, "RATE_LIMITED");
  }
}
