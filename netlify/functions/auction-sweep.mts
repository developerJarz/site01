/**
 * Runs the auction / verification lifecycle sweep every minute by calling the app's protected
 * endpoint. Needs CRON_SECRET set in the Netlify environment (same value the app reads).
 * Bidding also settles itself whenever an auction is viewed, so a missed run only delays
 * notifications; it never lets a bid in after the end time.
 */
export default async function auctionSweep() {
  const base = (process.env.URL || process.env.NEXTAUTH_URL || "").replace(/\/$/, "");
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) {
    console.error("auction-sweep: URL or CRON_SECRET is not set");
    return;
  }
  const res = await fetch(`${base}/api/cron/auctions`, { headers: { authorization: `Bearer ${secret}` } });
  console.log("auction-sweep:", res.status, await res.text());
}

export const config = { schedule: "* * * * *" };
