"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { BadgeCheck, Bell, Gavel, Handshake, ShieldAlert, TrendingDown, Trophy } from "lucide-react";
import { cn, timeAgo } from "@/lib/utils";

interface Item { _id: string; type: string; title: string; body: string; link: string; readAt: string | null; createdAt: string }

/** Unread in-app notifications (bids, offers, verification), polled every 30s while the tab is visible. */
export function useNotificationCount(enabled: boolean) {
  const [count, setCount] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const load = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/api/notifications?count=1", { cache: "no-store" });
        if (!res.ok) return;
        const data = await res.json();
        if (!cancelled && typeof data.unread === "number") setCount(data.unread);
      } catch {
        // offline; keep the last count
      }
    };
    void load();
    const t = setInterval(load, 30_000);
    const onRead = () => setCount(0);
    window.addEventListener("carhat:notifications-read", onRead);
    document.addEventListener("visibilitychange", load);
    return () => {
      cancelled = true;
      clearInterval(t);
      window.removeEventListener("carhat:notifications-read", onRead);
      document.removeEventListener("visibilitychange", load);
    };
  }, [enabled]);
  return count;
}

const ICON: Record<string, typeof Bell> = {
  OUTBID: TrendingDown, BID_PLACED: Gavel, AUCTION_WON: Trophy, SALE_ACCEPTED: Handshake, OFFER_RECEIVED: Handshake, COUNTER_OFFER: Handshake,
  OFFER_ACCEPTED: Handshake, VERIFICATION_APPROVED: BadgeCheck, VERIFICATION_REJECTED: ShieldAlert, VERIFICATION_RESUBMIT: ShieldAlert,
  VERIFICATION_SUSPENDED: ShieldAlert, VERIFICATION_EXPIRED: ShieldAlert, AUCTION_CLOSED: Gavel,
};

export function NotificationFeed({ onNavigate }: { onNavigate?: () => void }) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [unread, setUnread] = useState(0);
  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/notifications", { cache: "no-store" });
      if (!res.ok) return setItems([]);
      const data = await res.json();
      setItems(data.items || []);
      setUnread(data.unread || 0);
    } catch {
      setItems([]);
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const markAll = async () => {
    await fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ all: true }) }).catch(() => null);
    window.dispatchEvent(new Event("carhat:notifications-read"));
    await load();
  };
  const open = (n: Item) => {
    if (!n.readAt) void fetch("/api/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: [n._id] }) }).catch(() => null);
    onNavigate?.();
  };

  if (!items) return <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-16 rounded-2xl" />)}</div>;
  if (!items.length) return null;
  return (
    <section aria-label="Activity">
      <div className="mb-2 flex items-center justify-between">
        <h3 className="text-sm font-bold text-night">Activity</h3>
        {unread > 0 && <button type="button" onClick={markAll} className="text-xs font-bold text-electric hover:underline">Mark all read</button>}
      </div>
      <ul className="space-y-1.5">
        {items.map((n) => {
          const Icon = ICON[n.type] || Bell;
          return (
            <li key={n._id}>
              <Link href={n.link || "/dashboard"} onClick={() => open(n)} className={cn("flex gap-3 rounded-2xl border p-3 transition hover:bg-mist", n.readAt ? "border-transparent" : "border-electric/20 bg-haze/50")}>
                <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-xl", n.readAt ? "bg-mist text-slate-text" : "bg-electric text-white")}><Icon size={17} aria-hidden /></span>
                <span className="min-w-0">
                  <span className="block text-sm font-semibold text-night">{n.title}</span>
                  {n.body && <span className="block text-[13px] text-slate-text">{n.body}</span>}
                  <span className="block text-xs text-slate-text">{timeAgo(n.createdAt)}</span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
