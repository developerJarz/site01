/**
 * Simple, explainable warning signs on an auction's bids, for staff review. They flag patterns
 * worth a look (shill bidding, throwaway accounts); none of them blocks a bid automatically.
 */
export interface FraudBid {
  bidderId: string;
  amount: number;
  previousHighest: number;
  ipHash?: string;
  at: Date;
  bidderJoinedAt?: Date | null;
}

export interface FraudSignal {
  code: "SHARED_NETWORK" | "NEW_ACCOUNT" | "LARGE_JUMP" | "RAPID_FIRE" | "SELLER_NETWORK";
  severity: "high" | "medium" | "low";
  message: string;
}

export function fraudSignals(bids: FraudBid[], opts: { sellerIpHashes?: string[] } = {}): FraudSignal[] {
  const signals: FraudSignal[] = [];
  const byIp = new Map<string, Set<string>>();
  for (const b of bids) {
    if (!b.ipHash) continue;
    if (!byIp.has(b.ipHash)) byIp.set(b.ipHash, new Set());
    byIp.get(b.ipHash)!.add(b.bidderId);
  }
  const shared = [...byIp.values()].filter((s) => s.size > 1);
  if (shared.length) {
    signals.push({ code: "SHARED_NETWORK", severity: "high", message: `${shared.reduce((n, s) => n + s.size, 0)} different bidders placed bids from the same network.` });
  }
  if (opts.sellerIpHashes?.length && bids.some((b) => b.ipHash && opts.sellerIpHashes!.includes(b.ipHash))) {
    signals.push({ code: "SELLER_NETWORK", severity: "high", message: "A bid came from the same network the seller used." });
  }
  const DAY = 86_400_000;
  const fresh = new Set(bids.filter((b) => b.bidderJoinedAt && b.at.getTime() - new Date(b.bidderJoinedAt).getTime() < 3 * DAY).map((b) => b.bidderId));
  if (fresh.size) signals.push({ code: "NEW_ACCOUNT", severity: "medium", message: `${fresh.size} bidder${fresh.size === 1 ? "" : "s"} joined less than 3 days before bidding.` });
  const jumps = bids.filter((b) => b.previousHighest > 0 && b.amount > b.previousHighest * 1.5);
  if (jumps.length) signals.push({ code: "LARGE_JUMP", severity: "low", message: `${jumps.length} bid${jumps.length === 1 ? " was" : "s were"} more than 50% above the previous highest.` });
  const sorted = [...bids].sort((a, b) => a.at.getTime() - b.at.getTime());
  const perBidder = new Map<string, Date[]>();
  for (const b of sorted) perBidder.set(b.bidderId, [...(perBidder.get(b.bidderId) || []), b.at]);
  for (const times of perBidder.values()) {
    for (let i = 4; i < times.length; i++) {
      if (times[i].getTime() - times[i - 4].getTime() < 60_000) {
        signals.push({ code: "RAPID_FIRE", severity: "low", message: "One bidder placed 5 bids within a minute." });
        return signals;
      }
    }
  }
  return signals;
}
