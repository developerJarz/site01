"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowRight, Gavel, Handshake } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState } from "@/components/ui/page";
import { CarImage } from "@/components/CarImage";
import type { PublicAuction } from "@/lib/auction/rules";
import { AuctionStatusPill, Countdown, Pill, Stat, request, taka, usePolling, useServerOffset } from "@/components/auction/shared";

interface Item {
  auction: PublicAuction & { reservePrice: number | null; result: { outcome: string; amount: number | null; decisionDueAt: string | null } | null; saleAmount: number | null };
  listing: { _id: string; title: string; slug: string; price: number; status: string; image: string } | null;
  pendingBuyerOffers: number;
  needsDecision: boolean;
}
interface Data {
  items: Item[];
  summary: { live: number; scheduled: number; needsDecision: number; pendingOffers: number; totalBids: number; sold: number };
  serverTime: string;
}

/** Seller overview: every car with bidding, and what needs a decision. */
export function SellerAuctions() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const offset = useServerOffset(data?.serverTime);
  const load = useCallback(async () => {
    try {
      setData(await request<Data>("/api/seller/auctions", { cache: "no-store" }));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load your auctions.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  usePolling(load, 20_000, !!data?.summary.live);

  if (error && !data) return <Alert>{error}</Alert>;
  if (!data) return <div className="grid gap-3">{[0, 1].map((i) => <div key={i} className="skeleton h-28 rounded-3xl" />)}</div>;

  const s = data.summary;
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
        <Stat label="Live now" value={s.live} tone="good" />
        <Stat label="Scheduled" value={s.scheduled} />
        <Stat label="Need your decision" value={s.needsDecision} tone={s.needsDecision ? "warn" : undefined} />
        <Stat label="Open buyer offers" value={s.pendingOffers} tone={s.pendingOffers ? "info" : undefined} />
        <Stat label="Bids received" value={s.totalBids} />
        <Stat label="Sold via bidding" value={s.sold} tone="good" />
      </div>

      {data.items.length === 0 ? (
        <EmptyState icon={Gavel} title="No bidding on your cars yet"
          body="Turn on bidding for any of your listings to let verified buyers compete. You set the starting bid, the increment and a private reserve; normal listings keep working as before."
          action={<Button asChild><Link href="/dashboard?view=listings">Choose a car</Link></Button>} />
      ) : (
        <ul className="grid gap-3">
          {data.items.map((i) => {
            const a = i.auction;
            return (
              <li key={a._id} className="rounded-3xl border border-hairline bg-white p-5 shadow-soft">
                <div className="flex flex-col gap-4 md:flex-row md:items-center">
                  <div className="relative size-20 shrink-0 overflow-hidden rounded-2xl bg-mist">
                    {i.listing && <CarImage src={i.listing.image} alt={i.listing.title} sizes="80px" className="object-cover" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <AuctionStatusPill status={a.status} />
                      {i.needsDecision && <Pill tone="warn"><AlertCircle size={12} aria-hidden /> Decide by {a.status === "ENDED" && i.auction.result?.decisionDueAt ? new Date(i.auction.result.decisionDueAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "soon"}</Pill>}
                      {i.pendingBuyerOffers > 0 && <Pill tone="info"><Handshake size={12} aria-hidden /> {i.pendingBuyerOffers} offer{i.pendingBuyerOffers === 1 ? "" : "s"}</Pill>}
                    </div>
                    <p className="mt-1.5 truncate font-bold text-night">{i.listing?.title || "Listing removed"}</p>
                    <dl className="mt-1 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-slate-text">
                      <div><dt className="inline">Highest: </dt><dd className="inline font-bold tabular text-night">{taka(a.currentHighestBid)}</dd></div>
                      <div><dt className="inline">Bids: </dt><dd className="inline font-bold tabular text-night">{a.bidCount}</dd></div>
                      <div><dt className="inline">Reserve: </dt><dd className="inline font-bold tabular text-night">{a.reservePrice ? `${taka(a.reservePrice)}${a.reserveMet ? " · met" : ""}` : "None"}</dd></div>
                      {a.status === "ACTIVE" && <div><dt className="inline">Ends in </dt><dd className="inline font-bold"><Countdown to={a.endsAt} offset={offset} /></dd></div>}
                      {a.status === "SCHEDULED" && <div><dt className="inline">Starts in </dt><dd className="inline font-bold"><Countdown to={a.startsAt} offset={offset} /></dd></div>}
                      {i.auction.saleAmount ? <div><dt className="inline">Sale: </dt><dd className="inline font-bold tabular text-verified">{taka(i.auction.saleAmount)}</dd></div> : null}
                    </dl>
                  </div>
                  {i.listing && (
                    <Button asChild variant={i.needsDecision || i.pendingBuyerOffers ? "default" : "secondary"} size="sm">
                      <Link href={`/dashboard/my-listings/${i.listing._id}/bids`}>{i.needsDecision ? "Review result" : "Manage bids"} <ArrowRight size={14} aria-hidden /></Link>
                    </Button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
