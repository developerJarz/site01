"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, ExternalLink, Pause, Play, Search, ShieldAlert, Square, XCircle } from "lucide-react";
import { Button, CountTabs, Modal, PageHeader, Panel, api, inputClass } from "@/components/admin/ui";
import { useToast } from "@/components/admin/Toast";
import { cn, formatTaka, timeAgo } from "@/lib/utils";
import { AUCTION_STATUS_LABEL, type AuctionStatus, type PublicAuction } from "@/lib/auction/rules";
import type { FraudSignal } from "@/lib/auction/fraud";
import { AuctionStatusPill, Countdown } from "@/components/auction/shared";

type Tab = "ACTIVE" | "SCHEDULED" | "PAUSED" | "ENDED" | "PENDING_SALE" | "SOLD" | "UNSOLD" | "CANCELLED" | "all";

interface Item {
  auction: PublicAuction & { reservePrice: number | null; cancelReason?: string; result: { outcome: string; amount: number | null } | null };
  listing: { _id: string; title: string; slug: string; price: number; image: string } | null;
  seller: { _id: string; name: string; email: string } | null;
  signals: FraudSignal[];
}
interface ListData { items: Item[]; counts: Record<string, number>; liveValue: number; serverTime: string }
interface Detail {
  auction: PublicAuction & { reservePrice: number | null; sellerId: string };
  bids: { id: string; amount: number; status: string; label: string; at: string; network: string; bidder: { id: string; name: string; email: string; joinedAt: string; status: string; verification: string } | null }[];
  events: { type: string; actorRole: string; at: string; data: Record<string, unknown> }[];
  signals: FraudSignal[];
}

export default function AdminAuctionsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("ACTIVE");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [data, setData] = useState<ListData | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setData(await api<ListData>(`/api/admin/auctions?status=${tab}${query ? `&q=${encodeURIComponent(query)}` : ""}`));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [tab, query, toast]);
  useEffect(() => {
    void load();
  }, [load]);
  useEffect(() => {
    if (tab !== "ACTIVE") return;
    const t = setInterval(() => document.visibilityState === "visible" && void load(), 15_000);
    return () => clearInterval(t);
  }, [tab, load]);

  const c = data?.counts || {};
  const flagged = data?.items.filter((i) => i.signals.some((s) => s.severity === "high")).length || 0;
  return (
    <div className="space-y-6">
      <PageHeader title="Auctions" description="Watch live bidding, check warning signs, and pause or cancel an auction when something is wrong. Every action needs a reason and is logged." />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Kpi label="Live now" value={c.ACTIVE || 0} />
        <Kpi label="Value of live top bids" value={formatTaka(data?.liveValue || 0)} />
        <Kpi label="Awaiting seller decision" value={c.ENDED || 0} />
        <Kpi label="High-risk on this page" value={flagged} warn={flagged > 0} />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <CountTabs label="Filter auctions" value={tab} onChange={setTab} tabs={[
          ...(["ACTIVE", "SCHEDULED", "PAUSED", "ENDED", "PENDING_SALE", "SOLD", "UNSOLD", "CANCELLED"] as AuctionStatus[]).map((s) => ({ value: s as Tab, label: AUCTION_STATUS_LABEL[s], count: c[s] })),
          { value: "all" as Tab, label: "All" },
        ]} />
        <form className="relative" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); }}>
          <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-text" aria-hidden />
          <input aria-label="Search by car" className={cn(inputClass, "w-64 pl-9")} placeholder="Search by car title" value={q} onChange={(e) => setQ(e.target.value)} />
        </form>
      </div>

      <Panel title={tab === "all" ? "All auctions" : AUCTION_STATUS_LABEL[tab as AuctionStatus]} flush>
        {!data ? <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-14 rounded-xl" />)}</div> : !data.items.length ? (
          <p className="px-6 pb-8 pt-4 text-sm text-slate-text">No auctions here.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[820px] text-sm">
              <thead className="border-y border-hairline bg-mist/60 text-left text-xs font-bold uppercase tracking-wide text-slate-text">
                <tr><th className="px-6 py-3">Car</th><th className="px-3 py-3">Seller</th><th className="px-3 py-3 text-right">Top bid</th><th className="px-3 py-3">Bids</th><th className="px-3 py-3">Time</th><th className="px-3 py-3">Signals</th><th className="px-6 py-3" /></tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {data.items.map((i) => {
                  const a = i.auction;
                  const high = i.signals.filter((s) => s.severity === "high").length;
                  return (
                    <tr key={a._id} className="hover:bg-mist/40">
                      <td className="px-6 py-3"><p className="max-w-64 truncate font-bold text-night">{i.listing?.title || "Removed listing"}</p><AuctionStatusPill status={a.status} className="mt-1" /></td>
                      <td className="px-3 py-3"><p className="font-semibold">{i.seller?.name}</p><p className="text-xs text-slate-text">{i.seller?.email}</p></td>
                      <td className="px-3 py-3 text-right"><p className="font-bold tabular">{a.currentHighestBid ? formatTaka(a.currentHighestBid) : "—"}</p><p className="text-xs text-slate-text">{a.reservePrice ? `reserve ${formatTaka(a.reservePrice)}` : "no reserve"}</p></td>
                      <td className="px-3 py-3 tabular">{a.bidCount} <span className="text-xs text-slate-text">/ {a.bidderCount} people</span></td>
                      <td className="px-3 py-3">{a.status === "ACTIVE" ? <Countdown to={a.endsAt} /> : a.status === "SCHEDULED" ? <Countdown to={a.startsAt} prefix="starts " /> : <span className="text-slate-text">{new Date(a.endsAt).toLocaleDateString("en-GB")}</span>}</td>
                      <td className="px-3 py-3">
                        {i.signals.length === 0 ? <span className="text-xs text-slate-text">None</span> : (
                          <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold", high ? "bg-danger-soft text-destructive" : "bg-warning-soft text-warning")}>
                            <AlertTriangle size={12} aria-hidden /> {i.signals.length}
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-right"><Button size="sm" onClick={() => setOpenId(a._id)}>Open</Button></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>

      {openId && <AuctionModal id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}

function Kpi({ label, value, warn }: { label: string; value: React.ReactNode; warn?: boolean }) {
  return (
    <div className="rounded-3xl border border-hairline bg-white p-5 shadow-soft">
      <p className="text-xs font-semibold text-slate-text">{label}</p>
      <p className={cn("mt-1 text-2xl font-extrabold tabular text-night", warn && "text-destructive")}>{value}</p>
    </div>
  );
}

function AuctionModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setD(await api<Detail>(`/api/admin/auctions/${id}`));
    } catch (e) {
      toast.error((e as Error).message);
      onClose();
    }
  }, [id, toast, onClose]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: "pause" | "resume" | "end_now" | "cancel") => {
    setBusy(action);
    try {
      await api(`/api/admin/auctions/${id}`, { method: "POST", body: JSON.stringify({ action, reason }) });
      toast.success("Done.");
      setReason("");
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const a = d?.auction;
  const needsReason = reason.trim().length < 5;
  return (
    <Modal open onClose={onClose} size="xl" title="Auction detail" description={a ? <span className="flex items-center gap-2"><AuctionStatusPill status={a.status} /> {a.bidCount} bids · ends {new Date(a.endsAt).toLocaleString("en-GB")}</span> : undefined}
      footer={a && (
        <>
          <input aria-label="Reason" className={cn(inputClass, "mr-auto max-w-sm")} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required, kept in the log)" maxLength={300} />
          {a.status === "ACTIVE" && <Button onClick={() => act("pause")} loading={busy === "pause"} disabled={needsReason}><Pause size={14} aria-hidden /> Pause</Button>}
          {a.status === "PAUSED" && <Button onClick={() => act("resume")} loading={busy === "resume"}><Play size={14} aria-hidden /> Resume</Button>}
          {(a.status === "ACTIVE" || a.status === "SCHEDULED") && <Button onClick={() => act("end_now")} loading={busy === "end_now"} disabled={needsReason}><Square size={14} aria-hidden /> End now</Button>}
          {["DRAFT", "SCHEDULED", "ACTIVE", "PAUSED", "ENDED", "PENDING_SALE"].includes(a.status) && <Button variant="danger" onClick={() => act("cancel")} loading={busy === "cancel"} disabled={needsReason}><XCircle size={14} aria-hidden /> Cancel auction</Button>}
        </>
      )}>
      {!d || !a ? <div className="skeleton h-80 rounded-2xl" /> : (
        <div className="grid gap-6 lg:grid-cols-[1.4fr_1fr]">
          <div className="space-y-5">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
              <Kpi label="Top bid" value={a.currentHighestBid ? formatTaka(a.currentHighestBid) : "—"} />
              <Kpi label="Reserve" value={a.reservePrice ? formatTaka(a.reservePrice) : "None"} />
              <Kpi label="Start / step" value={`${formatTaka(a.startingPrice)} / ${formatTaka(a.minIncrement)}`} />
              <Kpi label="Extensions" value={a.extensionCount} />
            </div>
            <section>
              <h3 className="text-sm font-extrabold text-night">Bids (newest first)</h3>
              <div className="mt-2 max-h-96 overflow-auto rounded-2xl border border-hairline">
                <table className="w-full text-sm">
                  <thead className="sticky top-0 bg-mist text-left text-xs font-bold uppercase text-slate-text">
                    <tr><th className="px-3 py-2">Bidder</th><th className="px-3 py-2 text-right">Amount</th><th className="px-3 py-2">Network</th><th className="px-3 py-2">When</th></tr>
                  </thead>
                  <tbody className="divide-y divide-hairline">
                    {d.bids.map((b) => (
                      <tr key={b.id}>
                        <td className="px-3 py-2">
                          <p className="font-semibold">{b.label} · {b.bidder?.name}</p>
                          <p className="text-xs text-slate-text">{b.bidder?.email} · joined {b.bidder ? timeAgo(b.bidder.joinedAt) : "?"} · ID {b.bidder?.verification.toLowerCase().replace(/_/g, " ")}</p>
                        </td>
                        <td className="px-3 py-2 text-right font-bold tabular">{formatTaka(b.amount)}<p className="text-xs font-medium text-slate-text">{b.status.toLowerCase()}</p></td>
                        <td className="px-3 py-2 font-mono text-xs text-slate-text">{b.network || "—"}</td>
                        <td className="px-3 py-2 text-xs text-slate-text">{timeAgo(b.at)}</td>
                      </tr>
                    ))}
                    {d.bids.length === 0 && <tr><td colSpan={4} className="px-3 py-4 text-slate-text">No bids.</td></tr>}
                  </tbody>
                </table>
              </div>
              <p className="mt-1.5 text-xs text-slate-text">&quot;Network&quot; is a short fingerprint of a one-way hash of the bidder&apos;s IP address. Matching values mean the same network, not necessarily the same person.</p>
            </section>
          </div>
          <div className="space-y-5">
            <section className="rounded-2xl border border-hairline p-4">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-night"><ShieldAlert size={15} aria-hidden /> Warning signs</h3>
              {d.signals.length === 0 ? <p className="mt-2 text-sm text-slate-text">Nothing unusual.</p> : (
                <ul className="mt-2 space-y-2 text-sm">
                  {d.signals.map((s) => (
                    <li key={s.code} className={cn("rounded-xl px-3 py-2", s.severity === "high" ? "bg-danger-soft text-destructive" : s.severity === "medium" ? "bg-warning-soft text-warning" : "bg-mist text-night")}>{s.message}</li>
                  ))}
                </ul>
              )}
            </section>
            <section className="rounded-2xl border border-hairline p-4">
              <h3 className="text-sm font-extrabold text-night">Timeline</h3>
              <ol className="mt-2 max-h-80 space-y-1.5 overflow-y-auto text-sm">
                {d.events.map((e, i) => (
                  <li key={i} className="flex justify-between gap-3"><span><span className="font-semibold">{e.type.toLowerCase().replace(/_/g, " ")}</span> <span className="text-slate-text">· {e.actorRole}</span>{typeof e.data.amount === "number" ? <span className="tabular"> · {formatTaka(e.data.amount)}</span> : null}{typeof e.data.reason === "string" ? <span className="text-slate-text"> · {e.data.reason}</span> : null}</span><time className="shrink-0 text-xs text-slate-text">{timeAgo(e.at)}</time></li>
                ))}
              </ol>
            </section>
            <Link href={`/admin/users?q=${encodeURIComponent(a.sellerId)}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-electric hover:underline"><ExternalLink size={14} aria-hidden /> Seller account</Link>
          </div>
        </div>
      )}
    </Modal>
  );
}
