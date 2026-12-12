"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertCircle, CheckCircle2, ChevronDown, Clock, Gavel, Handshake, Loader2, Lock, ShieldCheck, Timer, TrendingUp, Users } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn, timeAgo } from "@/lib/utils";
import type { PublicAuction } from "@/lib/auction/rules";
import { AuctionStatusPill, Countdown, Pill, Remaining, RequestError, newRequestKey, parseTaka, request, taka, usePolling, useServerOffset } from "./shared";

interface View {
  auction: PublicAuction;
  bids: { id: string; label: string; amount: number; at: string; leading: boolean; extended: boolean }[];
  events: { type: string; at: string; data: { to?: string } }[];
  viewer: {
    signedIn: boolean;
    isSeller: boolean;
    myHighestBid?: number | null;
    myLabel?: string | null;
    isLeading?: boolean;
    verificationStatus?: string;
    verified?: boolean;
    hasPhone?: boolean;
    offers?: { id: string; kind: string; fromRole: "BUYER" | "SELLER"; amount: number; status: string; expiresAt: string; message: string; createdAt: string }[];
  };
  serverTime: string;
}

const POLL_MS = 4000;

export function AuctionBiddingPanel({ auctionId, askingPrice, listingId, initial }: { auctionId: string; askingPrice: number; listingId: string; initial: PublicAuction }) {
  const pathname = usePathname();
  const [view, setView] = useState<View | null>(null);
  const [loadError, setLoadError] = useState("");
  const offset = useServerOffset(view?.serverTime);
  const a = view?.auction || initial;

  const load = useCallback(async () => {
    try {
      const data = await request<View & { changed: boolean }>(`/api/auctions/${auctionId}`, { cache: "no-store" });
      if (data.changed !== false) setView(data);
      setLoadError("");
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Couldn't refresh bidding.");
    }
  }, [auctionId]);

  useEffect(() => {
    void load();
  }, [load]);
  const live = a.status === "ACTIVE" || a.status === "SCHEDULED" || a.status === "PAUSED";
  usePolling(load, live ? POLL_MS : 30_000);

  // When the countdown reaches zero, ask the server straight away so the result shows promptly.
  const endsAtMs = new Date(a.status === "SCHEDULED" ? a.startsAt : a.endsAt).getTime();
  useEffect(() => {
    if (!live) return;
    const ms = endsAtMs - (Date.now() + offset);
    if (ms <= 0 || ms > 2 ** 31 - 1) return;
    const t = setTimeout(() => void load(), ms + 800);
    return () => clearTimeout(t);
  }, [endsAtMs, offset, live, load]);

  const v = view?.viewer;
  const minNext = a.minimumNextBid;
  const lastExtension = view?.events.find((e) => e.type === "EXTENDED");

  return (
    <section id="bidding" aria-labelledby="bidding-heading" className="scroll-mt-28 overflow-hidden rounded-3xl border border-hairline bg-white shadow-float">
      <div className="flex items-center justify-between gap-3 border-b border-hairline bg-mist/60 px-5 py-3.5">
        <h2 id="bidding-heading" className="flex items-center gap-2 text-base font-extrabold text-night"><Gavel size={18} className="text-electric" aria-hidden /> Bidding</h2>
        <AuctionStatusPill status={a.status} />
      </div>

      <div className="space-y-5 p-5">
        <div>
          <p className="text-xs font-semibold text-slate-text">{a.bidCount ? "Current highest bid" : "Starting bid"}</p>
          <p className="mt-1 text-3xl font-extrabold tabular text-electric">{taka(a.currentHighestBid ?? a.startingPrice)}</p>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {a.hasReserve ? (a.reserveMet ? <Pill tone="good"><CheckCircle2 size={12} aria-hidden /> Reserve met</Pill> : <Pill tone="warn">Reserve not yet met</Pill>) : <Pill tone="info">No reserve</Pill>}
            {a.requireVerification && <Pill tone="info"><ShieldCheck size={12} aria-hidden /> Verified bidders only</Pill>}
          </div>
        </div>

        <dl className="grid grid-cols-2 gap-3 text-sm">
          <Fact icon={Timer} label={a.status === "SCHEDULED" ? "Starts in" : a.status === "ACTIVE" ? "Ends in" : "Ended"}>
            {a.status === "SCHEDULED" ? <Countdown to={a.startsAt} offset={offset} /> : a.status === "ACTIVE" ? <Countdown to={a.endsAt} offset={offset} /> : new Date(a.endsAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}
          </Fact>
          <Fact icon={TrendingUp} label="Next minimum">{taka(minNext)}</Fact>
          <Fact icon={Users} label="Bids">{a.bidCount} from {a.bidderCount} bidder{a.bidderCount === 1 ? "" : "s"}</Fact>
          <Fact icon={Lock} label="Asking price">{taka(askingPrice)}</Fact>
        </dl>

        {a.extensionCount > 0 && (
          <p className="flex items-start gap-2 rounded-2xl bg-haze px-3.5 py-2.5 text-[13px] text-electric-deep">
            <Clock size={15} className="mt-0.5 shrink-0" aria-hidden />
            Extended {a.extensionCount} time{a.extensionCount === 1 ? "" : "s"} because of late bids{lastExtension ? ` (last ${timeAgo(lastExtension.at)})` : ""}. Bids in the final {Math.round((a.autoExtend?.windowSeconds || 120) / 60)} min add {Math.round((a.autoExtend?.extendSeconds || 120) / 60)} min.
          </p>
        )}
        {a.status === "PAUSED" && <Notice tone="warn">CarHat has paused bidding on this car while we check something. The clock is stopped; you'll get the lost time back.</Notice>}
        {loadError && <Notice tone="bad">{loadError}</Notice>}

        <BidActions view={view} auction={a} listingId={listingId} pathname={pathname} onChange={load} offset={offset} />

        {v?.offers && v.offers.length > 0 && <MyOffers offers={v.offers} onChange={load} />}

        <BidHistory bids={view?.bids} loading={!view} />

        {a.terms && (
          <details className="group rounded-2xl border border-hairline px-4 py-3 text-sm">
            <summary className="flex cursor-pointer list-none items-center justify-between font-semibold text-night">
              Seller&apos;s bidding terms <ChevronDown size={16} className="transition group-open:rotate-180" aria-hidden />
            </summary>
            <p className="mt-2 whitespace-pre-line text-slate-text">{a.terms}</p>
          </details>
        )}
        <p className="text-xs text-slate-text">
          A winning bid isn&apos;t a completed sale. The seller reviews the result, then you inspect the car and papers in a private deal room before paying.
        </p>
      </div>
    </section>
  );
}

function Fact({ icon: Icon, label, children }: { icon: typeof Timer; label: string; children: React.ReactNode }) {
  return (
    <div className="rounded-2xl bg-mist px-3.5 py-3">
      <dt className="flex items-center gap-1.5 text-xs font-semibold text-slate-text"><Icon size={13} aria-hidden /> {label}</dt>
      <dd className="mt-1 font-bold tabular text-night">{children}</dd>
    </div>
  );
}

function Notice({ tone, children }: { tone: "good" | "warn" | "bad" | "info"; children: React.ReactNode }) {
  return (
    <p role={tone === "bad" ? "alert" : "status"} className={cn("flex items-start gap-2 rounded-2xl px-3.5 py-2.5 text-[13px] font-medium",
      tone === "good" && "bg-verified-soft text-verified", tone === "warn" && "bg-warning-soft text-warning",
      tone === "bad" && "bg-danger-soft text-destructive", tone === "info" && "bg-haze text-electric-deep")}>
      <AlertCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
      <span>{children}</span>
    </p>
  );
}

function BidActions({ view, auction: a, listingId, pathname, onChange, offset }: { view: View | null; auction: PublicAuction; listingId: string; pathname: string; onChange: () => Promise<void>; offset: number }) {
  const v = view?.viewer;
  const [amountText, setAmountText] = useState("");
  const [consent, setConsent] = useState(false);
  const [confirming, setConfirming] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  const keyRef = useRef<string | null>(null);
  const [offerOpen, setOfferOpen] = useState(false);

  const minNext = a.minimumNextBid;
  const quick = useMemo(() => [minNext, minNext + a.minIncrement, minNext + a.minIncrement * 4], [minNext, a.minIncrement]);

  if (!view) return <div className="skeleton h-28 rounded-2xl" />;
  if (!v?.signedIn) {
    return (
      <div className="rounded-2xl border border-hairline p-4 text-sm">
        <p className="font-semibold text-night">Sign in to bid on this car.</p>
        <Button asChild className="mt-3 w-full"><Link href={`/login?callbackUrl=${encodeURIComponent(`${pathname}#bidding`)}`}>Sign in to bid</Link></Button>
      </div>
    );
  }
  if (v.isSeller) {
    return (
      <div className="rounded-2xl border border-hairline p-4 text-sm">
        <p className="font-semibold text-night">This is your car.</p>
        <p className="mt-1 text-slate-text">See every bid, bidder and offer, and accept the result when bidding closes.</p>
        <Button asChild className="mt-3 w-full"><Link href={`/dashboard/my-listings/${listingId}/bids`}>Manage bids</Link></Button>
      </div>
    );
  }

  const canBidNow = a.status === "ACTIVE";
  const needsVerification = a.requireVerification && !v.verified;

  const openConfirm = () => {
    setError("");
    setDone("");
    const amount = parseTaka(amountText || String(minNext));
    if (!amount) return setError("Enter your bid in taka, e.g. 23,50,000.");
    if (amount < minNext) return setError(`Your bid must be at least ${taka(minNext)}.`);
    keyRef.current = newRequestKey();
    setConfirming(amount);
  };

  const submit = async () => {
    if (!confirming || !keyRef.current) return;
    setBusy(true);
    setError("");
    try {
      const res = await request<{ bid: { amount: number }; extended: boolean; replayed: boolean }>(`/api/auctions/${a._id}/bids`, {
        method: "POST", key: keyRef.current, json: { amount: confirming, contactConsent: consent },
      });
      setDone(res.extended ? `Bid of ${taka(res.bid.amount)} placed. It came in the closing minutes, so bidding was extended.` : `Bid of ${taka(res.bid.amount)} placed. You're the highest bidder.`);
      setAmountText("");
      setConfirming(null);
      keyRef.current = null;
      await onChange();
    } catch (e) {
      // Network failures keep the same key, so pressing "Place bid" again can't bid twice.
      const err = e as RequestError;
      setError(err.message || "Couldn't place your bid.");
      if (err.status && err.status < 500) {
        setConfirming(null);
        keyRef.current = null;
        await onChange();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-3">
      {v.myHighestBid ? (
        v.isLeading ? <Notice tone="good">You&apos;re the highest bidder at {taka(v.myHighestBid)}{v.myLabel ? ` (shown as ${v.myLabel})` : ""}.</Notice>
          : canBidNow ? <Notice tone="warn">You&apos;ve been outbid. Your highest bid was {taka(v.myHighestBid)}.</Notice> : null
      ) : null}
      {done && <Notice tone="good">{done}</Notice>}
      {error && <Notice tone="bad">{error}</Notice>}

      {needsVerification && (a.status === "ACTIVE" || a.status === "SCHEDULED") ? (
        <div className="rounded-2xl border border-electric/20 bg-haze p-4 text-sm">
          <p className="flex items-center gap-2 font-bold text-electric-deep"><ShieldCheck size={16} aria-hidden /> Verify your identity to bid</p>
          <p className="mt-1 text-electric-deep/80">
            {v.verificationStatus === "PENDING" || v.verificationStatus === "UNDER_REVIEW"
              ? "Your documents are with our team. You can bid as soon as they're approved."
              : "This seller only accepts bids from buyers CarHat staff have checked. Upload your NID or driving licence; it's never shown to sellers."}
          </p>
          {!(v.verificationStatus === "PENDING" || v.verificationStatus === "UNDER_REVIEW") && (
            <Button asChild size="sm" className="mt-3"><Link href="/account/verification">Verify my identity</Link></Button>
          )}
        </div>
      ) : canBidNow ? (
        <div className="space-y-3 rounded-2xl border border-hairline p-4">
          <label htmlFor="bid-amount" className="text-sm font-bold text-night">Your bid (BDT)</label>
          <div className="flex gap-2">
            <input
              id="bid-amount" inputMode="numeric" autoComplete="off" className="field h-11 min-w-0 flex-1 text-[15px] tabular"
              placeholder={minNext.toLocaleString("en-IN")} value={amountText} onChange={(e) => setAmountText(e.target.value)}
              aria-describedby="bid-hint"
            />
            <Button onClick={openConfirm} disabled={busy}>Place bid</Button>
          </div>
          <p id="bid-hint" className="text-xs text-slate-text">Minimum {taka(minNext)} · increments of {taka(a.minIncrement)}</p>
          <div className="flex flex-wrap gap-1.5" aria-label="Quick amounts">
            {quick.map((q) => (
              <button key={q} type="button" onClick={() => setAmountText(q.toLocaleString("en-IN"))}
                className="rounded-full border border-hairline px-3 py-1.5 text-xs font-bold tabular text-night transition hover:border-electric hover:text-electric">
                {taka(q)}
              </button>
            ))}
          </div>
          <label className="flex items-start gap-2.5 text-[13px] text-slate-text">
            <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-electric)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} disabled={!v.hasPhone} />
            <span>{v.hasPhone ? "Let the seller see my phone number for this bid, so they can call me." : "Add a phone number in your verification to share it with sellers."}</span>
          </label>
        </div>
      ) : a.status === "SCHEDULED" ? (
        <Notice tone="info">Bidding opens <Countdown to={a.startsAt} offset={offset} prefix="in " />.</Notice>
      ) : a.status === "ENDED" || a.status === "PENDING_SALE" || a.status === "SOLD" || a.status === "UNSOLD" ? (
        <Notice tone="info">{a.status === "SOLD" ? "This car has been sold." : a.status === "PENDING_SALE" ? "The seller has agreed a sale." : a.status === "UNSOLD" ? "Bidding closed without a sale." : "Bidding has closed. The seller is reviewing the result."}</Notice>
      ) : a.status === "CANCELLED" ? <Notice tone="bad">Bidding on this car was cancelled.</Notice> : null}

      {a.directOffersEnabled && !needsVerification && ["SCHEDULED", "ACTIVE", "PAUSED", "ENDED"].includes(a.status) && (
        <>
          <Button variant="secondary" className="w-full" onClick={() => setOfferOpen(true)}><Handshake size={16} aria-hidden /> Make a direct offer</Button>
          <OfferDialog open={offerOpen} onOpenChange={setOfferOpen} auction={a} onDone={onChange} />
        </>
      )}

      <Dialog open={confirming !== null} onOpenChange={(o) => !o && !busy && setConfirming(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Place a bid of {taka(confirming)}?</DialogTitle>
            <DialogDescription>
              Bids are binding and can&apos;t be withdrawn. If you win, the seller reviews your bid before any sale.
              {consent ? " The seller will be able to see your phone number." : ""}
            </DialogDescription>
          </DialogHeader>
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirming(null)} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Placing…</> : "Confirm bid"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function OfferDialog({ open, onOpenChange, auction: a, onDone }: { open: boolean; onOpenChange: (o: boolean) => void; auction: PublicAuction; onDone: () => Promise<void> }) {
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const keyRef = useRef(newRequestKey());
  useEffect(() => {
    if (open) {
      keyRef.current = newRequestKey();
      setError("");
    }
  }, [open]);
  const submit = async () => {
    const n = parseTaka(amount);
    if (!n) return setError("Enter your offer in taka.");
    setBusy(true);
    setError("");
    try {
      await request(`/api/auctions/${a._id}/offers`, { method: "POST", key: keyRef.current, json: { kind: "direct", amount: n, message } });
      onOpenChange(false);
      setAmount("");
      setMessage("");
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send your offer.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !busy && onOpenChange(o)}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Make a direct offer</DialogTitle>
          <DialogDescription>The seller can accept, decline or counter. Offers expire after 48 hours. While bidding is live with bids, the seller can only accept once it closes.</DialogDescription>
        </DialogHeader>
        <div className="mt-2 space-y-3">
          <div>
            <label htmlFor="offer-amount" className="text-sm font-semibold">Your offer (BDT)</label>
            <input id="offer-amount" inputMode="numeric" className="field mt-1.5 h-11 w-full tabular" placeholder={a.startingPrice.toLocaleString("en-IN")} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </div>
          <div>
            <label htmlFor="offer-message" className="text-sm font-semibold">Message (optional)</label>
            <textarea id="offer-message" maxLength={500} rows={3} className="field mt-1.5 w-full py-2.5" value={message} onChange={(e) => setMessage(e.target.value)} placeholder="E.g. I can inspect this weekend." />
          </div>
          {error && <Notice tone="bad">{error}</Notice>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => onOpenChange(false)} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Sending…" : "Send offer"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function OfferResponseButtons({ offerId, onDone, compact }: { offerId: string; onDone: () => Promise<void> | void; compact?: boolean }) {
  const [busy, setBusy] = useState<"accept" | "reject" | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const act = async (action: "accept" | "reject") => {
    setBusy(action);
    setError("");
    try {
      await request(`/api/offers/${offerId}/respond`, { method: "POST", json: { action } });
      setConfirm(false);
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update the offer.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <Button size="sm" onClick={() => setConfirm(true)} disabled={!!busy}>Accept</Button>
        <Button size="sm" variant="secondary" onClick={() => act("reject")} disabled={!!busy}>{busy === "reject" ? "Declining…" : "Decline"}</Button>
      </div>
      {error && <p role="alert" className={cn("text-xs font-medium text-destructive", compact && "max-w-56")}>{error}</p>}
      <Dialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Accept this price?</DialogTitle>
            <DialogDescription>This agrees the sale in principle and opens a private deal room. Inspect the car and its papers before paying anything.</DialogDescription>
          </DialogHeader>
          {error && <p role="alert" className="text-sm font-medium text-destructive">{error}</p>}
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirm(false)} disabled={!!busy}>Cancel</Button>
            <Button onClick={() => act("accept")} disabled={!!busy}>{busy === "accept" ? "Accepting…" : "Accept"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function MyOffers({ offers, onChange }: { offers: NonNullable<View["viewer"]["offers"]>; onChange: () => Promise<void> }) {
  return (
    <div className="rounded-2xl border border-hairline p-4">
      <h3 className="text-sm font-bold text-night">Your offers</h3>
      <ul className="mt-2 divide-y divide-hairline">
        {offers.map((o) => (
          <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
            <div>
              <p className="font-bold tabular text-night">{taka(o.amount)} <span className="font-medium text-slate-text">{o.fromRole === "SELLER" ? "· seller's counteroffer" : "· your offer"}</span></p>
              <p className="text-xs text-slate-text">{o.status === "PENDING" ? <>Expires in <Remaining to={o.expiresAt} /></> : o.status.toLowerCase().replace("_", " ")}</p>
            </div>
            {o.fromRole === "SELLER" && o.status === "PENDING" && <OfferResponseButtons offerId={o.id} onDone={onChange} compact />}
          </li>
        ))}
      </ul>
    </div>
  );
}

function BidHistory({ bids, loading }: { bids?: View["bids"]; loading: boolean }) {
  const [all, setAll] = useState(false);
  if (loading) return <div className="skeleton h-24 rounded-2xl" />;
  if (!bids?.length) return <p className="rounded-2xl bg-mist px-4 py-3 text-sm text-slate-text">No bids yet. Be the first.</p>;
  const shown = all ? bids : bids.slice(0, 6);
  return (
    <div>
      <h3 className="text-sm font-bold text-night">Bid history</h3>
      <ol className="mt-2 divide-y divide-hairline rounded-2xl border border-hairline">
        {shown.map((b, i) => (
          <li key={b.id} className={cn("flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm", i === 0 && "bg-verified-soft/50")}>
            <span className="min-w-0">
              <span className="font-semibold text-night">{b.label}</span>
              {b.extended && <span className="ml-1.5 text-xs text-electric">extended</span>}
              <span className="block text-xs text-slate-text">{timeAgo(b.at)}</span>
            </span>
            <span className={cn("font-bold tabular", i === 0 ? "text-verified" : "text-night")}>{taka(b.amount)}</span>
          </li>
        ))}
      </ol>
      {bids.length > 6 && (
        <button type="button" onClick={() => setAll((x) => !x)} className="mt-2 text-xs font-bold text-electric hover:underline">
          {all ? "Show fewer" : `Show all ${bids.length} bids`}
        </button>
      )}
    </div>
  );
}
