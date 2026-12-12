"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft, BadgeCheck, CheckCircle2, Clock, ExternalLink, Gavel, Handshake, Lock, Pencil, Phone, ShieldQuestion, Trophy, XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert, EmptyState } from "@/components/ui/page";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { CarImage } from "@/components/CarImage";
import { cn, timeAgo } from "@/lib/utils";
import type { PublicAuction } from "@/lib/auction/rules";
import { AuctionStatusPill, Countdown, Pill, Remaining, Stat, newRequestKey, parseTaka, request, taka, usePolling, useServerOffset } from "@/components/auction/shared";
import { BiddingSetupForm } from "@/components/auction/BiddingSetupForm";

interface Bidder {
  label: string;
  name: string | null;
  memberSince: string | null;
  city: string;
  verified: boolean;
  verificationType: string | null;
  totalBids: number;
  auctionsBidOn: number;
  phone: string | null;
}
interface Data {
  listing: { _id: string; title: string; slug: string; price: number; status: string; saleType: string; image: string };
  auction: (PublicAuction & {
    reservePrice: number | null;
    locked: boolean;
    result: { outcome: "NO_BIDS" | "RESERVE_NOT_MET" | "RESERVE_MET"; amount: number | null; winningBidId: string | null; decisionDueAt: string | null; closedAt: string } | null;
    sale: { amount: number; acceptedAt: string; dealRoomId: string | null; completedAt?: string } | null;
    cancelReason?: string;
  }) | null;
  bids: { id: string; amount: number; status: string; at: string; extended: boolean; bidder: Bidder }[];
  offers: { id: string; kind: string; fromRole: "BUYER" | "SELLER"; amount: number; message: string; status: string; expiresAt: string; createdAt: string; inReplyToBidId: string | null; bidder: Bidder }[];
  events: { type: string; actorRole: string; at: string; data: { amount?: number; bidderLabel?: string; to?: string; reason?: string } }[];
  serverTime: string;
}

const EVENT_TEXT: Record<string, (d: Data["events"][number]["data"]) => string> = {
  CREATED: () => "Bidding set up", UPDATED: () => "Settings changed", STARTED: () => "Bidding opened",
  BID_PLACED: (d) => `${d.bidderLabel} bid ${taka(d.amount)}`, EXTENDED: () => "Extended after a late bid",
  PAUSED: (d) => `Paused by CarHat${d.reason ? `: ${d.reason}` : ""}`, RESUMED: () => "Resumed", CLOSED: () => "Bidding closed",
  ACCEPTED: (d) => `Sale agreed at ${taka(d.amount)}`, DECLINED: () => "Result declined", OFFER_MADE: (d) => `Direct offer of ${taka(d.amount)}`,
  COUNTER_OFFER: (d) => `You countered at ${taka(d.amount)}`, OFFER_ACCEPTED: (d) => `Offer of ${taka(d.amount)} accepted`,
  OFFER_REJECTED: () => "Offer declined", SOLD: () => "Marked sold", UNSOLD: () => "Closed without a sale", CANCELLED: (d) => `Cancelled${d.reason ? `: ${d.reason}` : ""}`,
};

export function SellerAuctionManager({ listingId }: { listingId: string }) {
  const [data, setData] = useState<Data | null>(null);
  const [error, setError] = useState("");
  const [notFound, setNotFound] = useState(false);
  const [editing, setEditing] = useState(false);
  const [counterFor, setCounterFor] = useState<{ bidId?: string; offerId?: string; base: number; label: string } | null>(null);
  const offset = useServerOffset(data?.serverTime);

  const load = useCallback(async () => {
    try {
      const res = await fetch(`/api/seller/listings/${listingId}/bids`, { cache: "no-store" });
      const json = await res.json().catch(() => ({}));
      if (res.status === 404) return setNotFound(true);
      if (!res.ok) throw new Error(json.error || "Couldn't load bids.");
      setData(json);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load bids.");
    }
  }, [listingId]);
  useEffect(() => {
    void load();
  }, [load]);
  const a = data?.auction;
  usePolling(load, a?.status === "ACTIVE" ? 5000 : 30_000, !!a && ["ACTIVE", "SCHEDULED", "ENDED", "PAUSED"].includes(a.status));

  if (notFound) return <EmptyState icon={ShieldQuestion} title="Car not found" body="This car doesn't exist or isn't yours." action={<Button asChild><Link href="/dashboard">Back to dashboard</Link></Button>} />;
  if (error && !data) return <Alert>{error}</Alert>;
  if (!data) return <div className="space-y-4"><div className="skeleton h-24 rounded-3xl" /><div className="skeleton h-64 rounded-3xl" /></div>;

  const l = data.listing;
  const canSetUp = (!a || ["UNSOLD", "CANCELLED"].includes(a.status)) && l.status !== "sold" && l.status !== "removed";
  const editable = a && !a.locked && ["DRAFT", "SCHEDULED", "ACTIVE", "PAUSED"].includes(a.status);

  return (
    <div className="space-y-6">
      <Link href="/dashboard?view=offers" className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-text hover:text-electric"><ArrowLeft size={15} aria-hidden /> All my auctions</Link>

      <header className="flex flex-col gap-4 rounded-3xl border border-hairline bg-white p-5 shadow-soft sm:flex-row sm:items-center">
        <div className="relative size-20 shrink-0 overflow-hidden rounded-2xl bg-mist"><CarImage src={l.image} alt={l.title} sizes="80px" className="object-cover" /></div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">{a ? <AuctionStatusPill status={a.status} /> : <Pill>Normal listing</Pill>}{l.status !== "active" && <Pill tone="warn">Listing {l.status}</Pill>}</div>
          <h1 className="mt-1.5 truncate text-xl font-extrabold text-night md:text-2xl">{l.title}</h1>
          <p className="text-sm text-slate-text">Asking price {taka(l.price)}</p>
        </div>
        <Button asChild variant="secondary" size="sm"><Link href={`/cars/${l.slug}#bidding`}><ExternalLink size={14} aria-hidden /> View public page</Link></Button>
      </header>

      {error && <Alert>{error}</Alert>}

      {(canSetUp || editing) && (
        <section className="rounded-3xl border border-hairline bg-white p-5 shadow-soft md:p-7">
          {a?.status === "UNSOLD" && !editing && <Alert tone="info" className="mb-5">The last auction closed without a sale. You can run bidding again.</Alert>}
          {l.status === "pending" && <Alert tone="info" className="mb-5">Your car is waiting for approval. Bidding will start automatically once it&apos;s live.</Alert>}
          <BiddingSetupForm listingId={l._id} askingPrice={l.price} existing={editing && a ? a : null}
            onSaved={async () => { setEditing(false); await load(); }} onCancel={editing ? () => setEditing(false) : undefined} />
        </section>
      )}

      {a && !editing && !["UNSOLD", "CANCELLED"].includes(a.status) && (
        <>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-6">
            <Stat label={a.bidCount ? "Highest bid" : "Starting bid"} value={taka(a.currentHighestBid ?? a.startingPrice)} tone="info" />
            <Stat label="Bids" value={a.bidCount} hint={`${a.bidderCount} bidder${a.bidderCount === 1 ? "" : "s"}`} />
            <Stat label="Reserve" value={a.reservePrice ? taka(a.reservePrice) : "None"} hint={a.reservePrice ? (a.reserveMet ? "Met" : "Not met yet") : undefined} tone={a.reserveMet ? "good" : undefined} />
            <Stat label="Next minimum" value={taka(a.minimumNextBid)} />
            <Stat label={a.status === "SCHEDULED" ? "Starts in" : a.status === "ACTIVE" ? "Ends in" : "Ended"}
              value={a.status === "ACTIVE" ? <Countdown to={a.endsAt} offset={offset} /> : a.status === "SCHEDULED" ? <Countdown to={a.startsAt} offset={offset} /> : new Date(a.endsAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} />
            <Stat label="Extensions" value={a.extensionCount} hint={a.autoExtend?.enabled ? `+${Math.round(a.autoExtend.extendSeconds / 60)} min each` : "Off"} />
          </div>

          <SettingsBar auction={a} editable={!!editable} onEdit={() => setEditing(true)} onChange={load} />
          <ResultPanel data={data} onChange={load} onCounter={setCounterFor} />
        </>
      )}

      {a && a.status === "CANCELLED" && <Alert tone="info">This auction was cancelled{a.cancelReason ? `: ${a.cancelReason}` : ""}.</Alert>}

      {a && (
        <div className="grid gap-6 lg:grid-cols-[1fr_340px]">
          <div className="space-y-6">
            <BidsTable data={data} onCounter={setCounterFor} />
            <OffersPanel data={data} onChange={load} onCounter={setCounterFor} />
          </div>
          <Timeline events={data.events} />
        </div>
      )}

      {a && <CounterDialog auctionId={a._id} target={counterFor} onClose={() => setCounterFor(null)} onDone={load} />}
    </div>
  );
}

function SettingsBar({ auction: a, editable, onEdit, onChange }: { auction: NonNullable<Data["auction"]>; editable: boolean; onEdit: () => void; onChange: () => Promise<void> }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const cancel = async () => {
    setBusy(true);
    setError("");
    try {
      await request(`/api/auctions/${a._id}`, { method: "PATCH", json: { action: "cancel", reason: "Cancelled by the seller" } });
      setConfirm(false);
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't cancel.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-hairline bg-white px-5 py-4 shadow-soft">
      <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-slate-text">
        <span>Start {taka(a.startingPrice)}</span>
        <span>Increment {taka(a.minIncrement)}</span>
        <span>{a.requireVerification ? "Verified bidders only" : "Any signed-in buyer"}</span>
        <span>{a.directOffersEnabled ? "Direct offers on" : "Direct offers off"}</span>
        <span>Ends {new Date(a.endsAt).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" })}</span>
      </div>
      {a.locked ? (
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-text"><Lock size={13} aria-hidden /> Settings locked after the first bid</span>
      ) : editable ? (
        <div className="flex gap-2">
          <Button size="sm" variant="secondary" onClick={onEdit}><Pencil size={14} aria-hidden /> Edit settings</Button>
          <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>Cancel auction</Button>
        </div>
      ) : null}
      <Dialog open={confirm} onOpenChange={(o) => !busy && setConfirm(o)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Cancel bidding on this car?</DialogTitle>
            <DialogDescription>The car goes back to a normal listing at its asking price. You can set up bidding again later.</DialogDescription>
          </DialogHeader>
          {error && <Alert>{error}</Alert>}
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirm(false)} disabled={busy}>Keep it</Button>
            <Button onClick={cancel} disabled={busy}>{busy ? "Cancelling…" : "Cancel auction"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function ResultPanel({ data, onChange, onCounter }: { data: Data; onChange: () => Promise<void>; onCounter: (t: { bidId?: string; base: number; label: string }) => void }) {
  const a = data.auction!;
  const [confirm, setConfirm] = useState<"accept" | "decline" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  if (a.status === "PENDING_SALE" || a.status === "SOLD") {
    return (
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-verified/25 bg-verified-soft p-5">
        <div className="flex items-center gap-3">
          <Trophy size={22} className="text-verified" aria-hidden />
          <div>
            <p className="font-extrabold text-night">{a.status === "SOLD" ? "Sold" : "Sale agreed"} at {taka(a.sale?.amount)}</p>
            <p className="text-sm text-slate-text">{a.status === "SOLD" ? "The deal room was completed." : "Arrange the inspection and paperwork in the private deal room. Mark it completed after handover."}</p>
          </div>
        </div>
        {a.sale?.dealRoomId && <Button asChild><Link href={`/deals/${a.sale.dealRoomId}`}><Handshake size={16} aria-hidden /> Open deal room</Link></Button>}
      </section>
    );
  }
  if (a.status !== "ENDED" || !a.result) return null;
  const top = data.bids.find((b) => b.id === a.result!.winningBidId);
  const act = async (action: "accept" | "decline") => {
    setBusy(true);
    setError("");
    try {
      await request(`/api/seller/auctions/${a._id}/result`, { method: "POST", json: { action } });
      setConfirm(null);
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't save your decision.");
    } finally {
      setBusy(false);
    }
  };
  const belowReserve = a.result.outcome === "RESERVE_NOT_MET";
  return (
    <section className={cn("rounded-3xl border p-5 md:p-6", belowReserve ? "border-warning/25 bg-warning-soft" : "border-electric/20 bg-haze")}>
      <p className="text-xs font-bold uppercase tracking-wide text-slate-text">Bidding closed · your decision</p>
      <h2 className="mt-1 text-2xl font-extrabold text-night">Highest bid {taka(a.result.amount)}{top ? ` from ${top.bidder.label}` : ""}</h2>
      <p className="mt-1 text-sm text-slate-text">
        {belowReserve ? `This is below your reserve of ${taka(a.reservePrice)}. You can still accept it, send a counteroffer, or decline.` : "It meets your reserve."}
        {a.result.decisionDueAt ? <> Decide within <Remaining to={a.result.decisionDueAt} />, or it closes unsold.</> : null}
      </p>
      {top && <BidderCard bidder={top.bidder} className="mt-4 bg-white" />}
      {error && <Alert className="mt-4">{error}</Alert>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button onClick={() => setConfirm("accept")} disabled={!top}><CheckCircle2 size={16} aria-hidden /> Accept {taka(a.result.amount)}</Button>
        {top && <Button variant="secondary" onClick={() => onCounter({ bidId: top.id, base: top.amount, label: top.bidder.label })}>Send counteroffer</Button>}
        <Button variant="ghost" onClick={() => setConfirm("decline")}><XCircle size={16} aria-hidden /> Decline</Button>
      </div>
      <Dialog open={!!confirm} onOpenChange={(o) => !busy && !o && setConfirm(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{confirm === "accept" ? `Accept ${taka(a.result.amount)}?` : "Decline the highest bid?"}</DialogTitle>
            <DialogDescription>
              {confirm === "accept"
                ? "This agrees the sale in principle and opens a private deal room with the buyer. The sale is complete only after inspection and handover."
                : "The auction closes without a sale. Your car stays listed at its asking price."}
            </DialogDescription>
          </DialogHeader>
          {error && <Alert>{error}</Alert>}
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setConfirm(null)} disabled={busy}>Back</Button>
            <Button onClick={() => confirm && act(confirm)} disabled={busy}>{busy ? "Saving…" : confirm === "accept" ? "Accept and open deal room" : "Decline"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function BidderCard({ bidder: b, className }: { bidder: Bidder; className?: string }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-x-5 gap-y-2 rounded-2xl border border-hairline px-4 py-3 text-sm", className)}>
      <span className="font-bold text-night">{b.label}{b.name ? ` · ${b.name}` : ""}</span>
      {b.verified ? <Pill tone="good"><BadgeCheck size={12} aria-hidden /> ID verified</Pill> : <Pill>Not verified</Pill>}
      {b.memberSince && <span className="text-slate-text">Member since {new Date(b.memberSince).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}</span>}
      <span className="text-slate-text">{b.totalBids} bids on {b.auctionsBidOn} car{b.auctionsBidOn === 1 ? "" : "s"}</span>
      {b.phone ? <a href={`tel:${b.phone}`} className="inline-flex items-center gap-1 font-bold text-electric hover:underline"><Phone size={13} aria-hidden /> {b.phone}</a> : <span className="text-xs text-slate-text">Phone not shared</span>}
    </div>
  );
}

function BidsTable({ data, onCounter }: { data: Data; onCounter: (t: { bidId?: string; base: number; label: string }) => void }) {
  const a = data.auction!;
  if (!data.bids.length) {
    return <EmptyState icon={Gavel} title="No bids yet" body={a.status === "SCHEDULED" ? "Bidding hasn't opened yet." : "Share your car's page to bring in buyers. New bids appear here instantly."} />;
  }
  return (
    <section className="overflow-hidden rounded-3xl border border-hairline bg-white shadow-soft">
      <h2 className="border-b border-hairline px-5 py-4 text-base font-extrabold text-night">All bids ({data.bids.length})</h2>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-mist/60 text-left text-xs font-bold uppercase tracking-wide text-slate-text">
            <tr><th className="px-5 py-3">#</th><th className="px-3 py-3">Bidder</th><th className="px-3 py-3 text-right">Amount</th><th className="px-3 py-3">When</th><th className="px-3 py-3">Status</th><th className="px-5 py-3"><span className="sr-only">Actions</span></th></tr>
          </thead>
          <tbody className="divide-y divide-hairline">
            {data.bids.map((b, i) => (
              <tr key={b.id} className={cn(i === 0 && "bg-verified-soft/40")}>
                <td className="px-5 py-3 font-bold tabular text-slate-text">{i + 1}</td>
                <td className="px-3 py-3">
                  <p className="flex items-center gap-1.5 font-bold text-night">{b.bidder.label}{b.bidder.verified && <BadgeCheck size={14} className="text-verified" aria-label="ID verified" />}{b.bidder.name && <span className="font-medium text-slate-text">· {b.bidder.name}</span>}</p>
                  <p className="text-xs text-slate-text">
                    {b.bidder.phone ? <a href={`tel:${b.bidder.phone}`} className="font-semibold text-electric hover:underline">{b.bidder.phone}</a> : "Phone not shared"}
                    {b.bidder.memberSince && ` · joined ${new Date(b.bidder.memberSince).toLocaleDateString("en-GB", { month: "short", year: "numeric" })}`}
                  </p>
                </td>
                <td className="px-3 py-3 text-right font-extrabold tabular text-night">{taka(b.amount)}</td>
                <td className="px-3 py-3 text-slate-text"><time dateTime={b.at} title={new Date(b.at).toLocaleString("en-GB")}>{timeAgo(b.at)}</time>{b.extended && <span className="ml-1 text-xs text-electric">· extended</span>}</td>
                <td className="px-3 py-3"><Pill tone={b.status === "LEADING" || b.status === "WON" || b.status === "ACCEPTED" ? "good" : b.status === "VOID" ? "bad" : "neutral"}>{b.status.charAt(0) + b.status.slice(1).toLowerCase()}</Pill></td>
                <td className="px-5 py-3 text-right">
                  {a.status === "ENDED" && <Button size="sm" variant="ghost" onClick={() => onCounter({ bidId: b.id, base: b.amount, label: b.bidder.label })}>Counter</Button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function OffersPanel({ data, onChange, onCounter }: { data: Data; onChange: () => Promise<void>; onCounter: (t: { offerId?: string; base: number; label: string }) => void }) {
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [accepting, setAccepting] = useState<Data["offers"][number] | null>(null);
  if (!data.offers.length) return null;
  const respond = async (id: string, action: "accept" | "reject" | "withdraw") => {
    setBusy(id + action);
    setError("");
    try {
      await request(`/api/offers/${id}/respond`, { method: "POST", json: { action } });
      setAccepting(null);
      await onChange();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't update the offer.");
    } finally {
      setBusy(null);
    }
  };
  return (
    <section className="rounded-3xl border border-hairline bg-white shadow-soft">
      <h2 className="border-b border-hairline px-5 py-4 text-base font-extrabold text-night">Offers &amp; counteroffers</h2>
      {error && <Alert className="m-5">{error}</Alert>}
      <ul className="divide-y divide-hairline">
        {data.offers.map((o) => {
          const open = o.status === "PENDING" && new Date(o.expiresAt) > new Date();
          return (
            <li key={o.id} className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
              <div className="min-w-0">
                <p className="font-bold text-night">
                  <span className="tabular">{taka(o.amount)}</span>{" "}
                  <span className="font-medium text-slate-text">{o.fromRole === "BUYER" ? `offer from ${o.bidder.label}` : `your counter to ${o.bidder.label}`}</span>
                </p>
                {o.message && <p className="mt-0.5 text-sm text-night">&ldquo;{o.message}&rdquo;</p>}
                <p className="mt-0.5 flex items-center gap-1 text-xs text-slate-text">
                  <Clock size={12} aria-hidden /> {open ? <>Expires in <Remaining to={o.expiresAt} /></> : `${o.status === "PENDING" ? "Expired" : o.status.charAt(0) + o.status.slice(1).toLowerCase()} · ${timeAgo(o.createdAt)}`}
                  {o.bidder.verified && <span className="ml-2 inline-flex items-center gap-0.5 text-verified"><BadgeCheck size={12} aria-hidden /> verified</span>}
                </p>
              </div>
              {open && o.fromRole === "BUYER" && (
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setAccepting(o)} disabled={!!busy}>Accept</Button>
                  <Button size="sm" variant="secondary" onClick={() => onCounter({ offerId: o.id, base: o.amount, label: o.bidder.label })} disabled={!!busy}>Counter</Button>
                  <Button size="sm" variant="ghost" onClick={() => respond(o.id, "reject")} disabled={!!busy}>Decline</Button>
                </div>
              )}
              {open && o.fromRole === "SELLER" && <Button size="sm" variant="ghost" onClick={() => respond(o.id, "withdraw")} disabled={!!busy}>Withdraw</Button>}
            </li>
          );
        })}
      </ul>
      <Dialog open={!!accepting} onOpenChange={(o) => !busy && !o && setAccepting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Accept {taka(accepting?.amount)}?</DialogTitle>
            <DialogDescription>This agrees the sale in principle, ends bidding and opens a private deal room with {accepting?.bidder.label}.</DialogDescription>
          </DialogHeader>
          {error && <Alert>{error}</Alert>}
          <div className="mt-2 flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setAccepting(null)} disabled={!!busy}>Back</Button>
            <Button onClick={() => accepting && respond(accepting.id, "accept")} disabled={!!busy}>{busy ? "Accepting…" : "Accept"}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function CounterDialog({ auctionId, target, onClose, onDone }: { auctionId: string; target: { bidId?: string; offerId?: string; base: number; label: string } | null; onClose: () => void; onDone: () => Promise<void> }) {
  const [amount, setAmount] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const key = useRef(newRequestKey());
  useEffect(() => {
    if (target) {
      key.current = newRequestKey();
      setAmount("");
      setMessage("");
      setError("");
    }
  }, [target]);
  const submit = async () => {
    if (!target) return;
    const n = parseTaka(amount);
    if (!n) return setError("Enter your counteroffer in taka.");
    if (n <= target.base) return setError(`A counteroffer must be higher than ${taka(target.base)}.`);
    setBusy(true);
    setError("");
    try {
      await request(`/api/auctions/${auctionId}/offers`, { method: "POST", key: key.current, json: { kind: "counter", bidId: target.bidId, offerId: target.offerId, amount: n, message } });
      onClose();
      await onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't send the counteroffer.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!target} onOpenChange={(o) => !busy && !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Counter {target?.label}&apos;s {taka(target?.base)}</DialogTitle>
          <DialogDescription>They can accept or decline within 48 hours. Their original bid stays on record unchanged.</DialogDescription>
        </DialogHeader>
        <div className="mt-2 space-y-3">
          <div>
            <label htmlFor="counter-amount" className="text-sm font-semibold">Your price (BDT)</label>
            <input id="counter-amount" inputMode="numeric" className="field mt-1.5 h-11 w-full tabular" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={target ? (target.base + 50_000).toLocaleString("en-IN") : ""} />
          </div>
          <div>
            <label htmlFor="counter-msg" className="text-sm font-semibold">Message (optional)</label>
            <textarea id="counter-msg" rows={3} maxLength={500} className="field mt-1.5 w-full py-2.5" value={message} onChange={(e) => setMessage(e.target.value)} />
          </div>
          {error && <Alert>{error}</Alert>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={onClose} disabled={busy}>Cancel</Button>
            <Button onClick={submit} disabled={busy}>{busy ? "Sending…" : "Send counteroffer"}</Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function Timeline({ events }: { events: Data["events"] }) {
  return (
    <aside className="h-fit rounded-3xl border border-hairline bg-white p-5 shadow-soft lg:sticky lg:top-24">
      <h2 className="text-base font-extrabold text-night">Activity</h2>
      {events.length === 0 ? <p className="mt-3 text-sm text-slate-text">Nothing yet.</p> : (
        <ol className="mt-3 space-y-3 border-l border-hairline pl-4">
          {events.map((e, i) => (
            <li key={i} className="relative text-sm">
              <span className={cn("absolute -left-[21px] top-1.5 size-2.5 rounded-full", e.type === "BID_PLACED" ? "bg-electric" : e.type === "EXTENDED" ? "bg-warning" : "bg-hairline")} aria-hidden />
              <p className="font-semibold text-night">{(EVENT_TEXT[e.type] || (() => e.type))(e.data)}</p>
              <p className="text-xs text-slate-text">{timeAgo(e.at)}</p>
            </li>
          ))}
        </ol>
      )}
    </aside>
  );
}
