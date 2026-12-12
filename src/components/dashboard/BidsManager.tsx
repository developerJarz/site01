"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { ArrowRight, BadgeCheck, Gavel, Handshake, ShieldAlert, ShieldCheck, Trophy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState } from "@/components/ui/page";
import { CarImage } from "@/components/CarImage";
import { cn, timeAgo } from "@/lib/utils";
import type { PublicAuction } from "@/lib/auction/rules";
import { AuctionStatusPill, Countdown, Pill, Remaining, Stat, request, taka, usePolling, useServerOffset } from "@/components/auction/shared";
import { OfferResponseButtons } from "@/components/auction/AuctionBiddingPanel";

type Standing = "LEADING" | "OUTBID" | "AWAITING_SELLER" | "SALE_AGREED" | "PURCHASED" | "LOST" | "NOT_ACCEPTED" | "CANCELLED" | "OFFER_ONLY";

interface Item {
  auction: PublicAuction;
  listing: { _id: string; title: string; slug: string; price: number; location: string; image: string } | null;
  myBest: { amount: number; count: number; lastAt: string; label: string } | null;
  standing: Standing;
  dealRoomId: string | null;
  counterOffers: { id: string; amount: number; message: string; status: string; expiresAt: string; createdAt: string }[];
  myOffers: { id: string; amount: number; status: string; expiresAt: string; createdAt: string }[];
}
interface Data {
  items: Item[];
  summary: { leading: number; outbid: number; awaitingSeller: number; counterOffers: number; won: number };
  verification: { status: string; statusLabel: string; canBid: boolean; expiresAt: string | null };
  serverTime: string;
}

const STANDING: Record<Standing, { label: string; tone: "good" | "warn" | "bad" | "info" | "neutral" }> = {
  LEADING: { label: "You're winning", tone: "good" },
  OUTBID: { label: "Outbid", tone: "warn" },
  AWAITING_SELLER: { label: "Highest bid · seller reviewing", tone: "info" },
  SALE_AGREED: { label: "Sale agreed", tone: "good" },
  PURCHASED: { label: "Purchased", tone: "good" },
  LOST: { label: "Not won", tone: "neutral" },
  NOT_ACCEPTED: { label: "Seller declined", tone: "neutral" },
  CANCELLED: { label: "Auction cancelled", tone: "bad" },
  OFFER_ONLY: { label: "Offer sent", tone: "info" },
};

const FILTERS = [
  { key: "active", label: "Active" },
  { key: "action", label: "Needs you" },
  { key: "won", label: "Won" },
  { key: "past", label: "Past" },
] as const;
type Filter = (typeof FILTERS)[number]["key"];

export function BidsManager() {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const offset = useServerOffset(data?.serverTime);

  const load = useCallback(async () => {
    try {
      setData(await request<Data>("/api/user/bids", { cache: "no-store" }));
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load your bids.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  usePolling(load, 15_000, !!data?.items.some((i) => i.auction.status === "ACTIVE"));

  const groups = useMemo(() => {
    const items = data?.items || [];
    return {
      active: items.filter((i) => ["ACTIVE", "SCHEDULED", "PAUSED"].includes(i.auction.status)),
      action: items.filter((i) => i.counterOffers.some((c) => c.status === "PENDING") || i.standing === "OUTBID"),
      won: items.filter((i) => ["AWAITING_SELLER", "SALE_AGREED", "PURCHASED"].includes(i.standing)),
      past: items.filter((i) => ["LOST", "NOT_ACCEPTED", "CANCELLED"].includes(i.standing) || ["SOLD", "UNSOLD", "CANCELLED"].includes(i.auction.status)),
    };
  }, [data]);

  if (error && !data) return <Alert>{error}</Alert>;
  if (!data) return <div className="grid gap-3">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-28 rounded-3xl" />)}</div>;

  const v = data.verification;
  const shown = groups[filter];
  return (
    <div className="space-y-6">
      <VerificationStrip v={v} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-5">
        <Stat label="Winning now" value={data.summary.leading} tone="good" />
        <Stat label="Outbid" value={data.summary.outbid} tone={data.summary.outbid ? "warn" : undefined} />
        <Stat label="Counteroffers" value={data.summary.counterOffers} tone={data.summary.counterOffers ? "info" : undefined} hint="waiting for you" />
        <Stat label="Awaiting seller" value={data.summary.awaitingSeller} />
        <Stat label="Cars won" value={data.summary.won} tone="good" />
      </div>

      <div className="rounded-3xl border border-hairline bg-white shadow-soft">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-hairline px-5 py-4">
          <h2 className="flex items-center gap-2 text-lg font-extrabold text-night"><Gavel size={18} className="text-electric" aria-hidden /> My bids &amp; offers</h2>
          <div role="tablist" aria-label="Filter bids" className="flex flex-wrap gap-1 rounded-xl bg-mist p-1">
            {FILTERS.map((f) => (
              <button key={f.key} role="tab" aria-selected={filter === f.key} onClick={() => setFilter(f.key)}
                className={cn("rounded-lg px-3 py-1.5 text-xs font-bold transition", filter === f.key ? "bg-white text-night shadow-soft" : "text-slate-text hover:text-night")}>
                {f.label} <span className="tabular text-slate-text">{groups[f.key].length}</span>
              </button>
            ))}
          </div>
        </div>
        {error && <Alert className="m-5">{error}</Alert>}
        {shown.length === 0 ? (
          <EmptyState className="m-5 border-0" icon={Gavel}
            title={filter === "active" ? "No live bids" : filter === "action" ? "Nothing needs you right now" : filter === "won" ? "No wins yet" : "No past auctions"}
            body={filter === "active" ? "Find a car you like and place a bid. You'll be told here and by notification if someone outbids you." : undefined}
            action={filter === "active" ? <Button asChild><Link href="/auctions">Browse auctions <ArrowRight size={16} aria-hidden /></Link></Button> : undefined} />
        ) : (
          <ul className="divide-y divide-hairline">
            {shown.map((i) => <BidRow key={i.auction._id} item={i} offset={offset} onChange={load} />)}
          </ul>
        )}
      </div>
    </div>
  );
}

function VerificationStrip({ v }: { v: Data["verification"] }) {
  if (v.canBid) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-verified/25 bg-verified-soft px-5 py-4">
        <p className="flex items-center gap-2 text-sm font-bold text-verified"><BadgeCheck size={18} aria-hidden /> Verified bidder{v.expiresAt ? ` · valid until ${new Date(v.expiresAt).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}` : ""}</p>
        <Link href="/account/verification" className="text-xs font-bold text-verified hover:underline">View details</Link>
      </div>
    );
  }
  const pending = v.status === "PENDING" || v.status === "UNDER_REVIEW";
  return (
    <div className={cn("flex flex-wrap items-center justify-between gap-3 rounded-3xl border px-5 py-4", pending ? "border-electric/20 bg-haze" : "border-warning/25 bg-warning-soft")}>
      <div className="flex items-start gap-2.5">
        {pending ? <ShieldCheck size={18} className="mt-0.5 text-electric" aria-hidden /> : <ShieldAlert size={18} className="mt-0.5 text-warning" aria-hidden />}
        <div>
          <p className="text-sm font-bold text-night">Identity: {v.statusLabel}</p>
          <p className="text-xs text-slate-text">{pending ? "You can bid on verified-only cars as soon as our team approves it." : "Most sellers only accept bids from verified buyers."}</p>
        </div>
      </div>
      {!pending && <Button asChild size="sm"><Link href="/account/verification">{v.status === "NOT_SUBMITTED" ? "Verify now" : "Fix and resubmit"}</Link></Button>}
    </div>
  );
}

function BidRow({ item: i, offset, onChange }: { item: Item; offset: number; onChange: () => Promise<void> }) {
  const a = i.auction;
  const s = STANDING[i.standing];
  const pendingCounter = i.counterOffers.find((c) => c.status === "PENDING");
  return (
    <li className="p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
        <Link href={i.listing ? `/cars/${i.listing.slug}#bidding` : "#"} className="relative size-20 shrink-0 overflow-hidden rounded-2xl bg-mist sm:size-24">
          {i.listing && <CarImage src={i.listing.image} alt={i.listing.title} sizes="96px" className="object-cover" />}
        </Link>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <Pill tone={s.tone}>{i.standing === "PURCHASED" || i.standing === "SALE_AGREED" ? <Trophy size={12} aria-hidden /> : null}{s.label}</Pill>
            <AuctionStatusPill status={a.status} />
          </div>
          <Link href={i.listing ? `/cars/${i.listing.slug}#bidding` : "#"} className="mt-1.5 block truncate font-bold text-night hover:text-electric">{i.listing?.title || "Car no longer listed"}</Link>
          <dl className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-slate-text">
            {i.myBest && <div><dt className="inline">Your best: </dt><dd className="inline font-bold tabular text-night">{taka(i.myBest.amount)}</dd></div>}
            <div><dt className="inline">Highest: </dt><dd className="inline font-bold tabular text-night">{taka(a.currentHighestBid)}</dd></div>
            {a.status === "ACTIVE" && <div><dt className="inline">Ends in </dt><dd className="inline font-bold"><Countdown to={a.endsAt} offset={offset} /></dd></div>}
            {a.status === "SCHEDULED" && <div><dt className="inline">Starts in </dt><dd className="inline font-bold"><Countdown to={a.startsAt} offset={offset} /></dd></div>}
            {i.myBest && <div>{i.myBest.count} bid{i.myBest.count === 1 ? "" : "s"} as {i.myBest.label} · last {timeAgo(i.myBest.lastAt)}</div>}
          </dl>
        </div>
        <div className="flex shrink-0 flex-wrap gap-2 sm:flex-col sm:items-end">
          {i.dealRoomId && <Button asChild size="sm"><Link href={`/deals/${i.dealRoomId}`}><Handshake size={14} aria-hidden /> Open deal room</Link></Button>}
          {i.standing === "OUTBID" && a.status === "ACTIVE" && i.listing && <Button asChild size="sm"><Link href={`/cars/${i.listing.slug}#bidding`}>Bid again · {taka(a.minimumNextBid)}+</Link></Button>}
          {!i.dealRoomId && i.standing !== "OUTBID" && i.listing && <Button asChild size="sm" variant="secondary"><Link href={`/cars/${i.listing.slug}#bidding`}>View car</Link></Button>}
        </div>
      </div>

      {pendingCounter && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-electric/25 bg-haze p-4">
          <div>
            <p className="text-sm font-bold text-electric-deep">The seller countered at {taka(pendingCounter.amount)}</p>
            {pendingCounter.message && <p className="mt-0.5 text-sm text-night">&ldquo;{pendingCounter.message}&rdquo;</p>}
            <p className="mt-0.5 text-xs text-slate-text">Expires in <Remaining to={pendingCounter.expiresAt} />. Your original bid stays on record.</p>
          </div>
          <OfferResponseButtons offerId={pendingCounter.id} onDone={onChange} />
        </div>
      )}
      {i.myOffers.length > 0 && (
        <p className="mt-3 text-xs text-slate-text">
          Your direct offers: {i.myOffers.slice(0, 3).map((o) => `${taka(o.amount)} (${o.status.toLowerCase()})`).join(", ")}
        </p>
      )}
    </li>
  );
}
