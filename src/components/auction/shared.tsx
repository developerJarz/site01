"use client";

import { useEffect, useRef, useState } from "react";
import { cn, formatTaka } from "@/lib/utils";
import { AUCTION_STATUS_LABEL, type AuctionStatus } from "@/lib/auction/rules";

/** A new key per user action, so a retried request can't create a second bid or offer. */
export function newRequestKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID().replace(/-/g, "")
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}

export class RequestError extends Error {
  status: number;
  code?: string;
  constructor(message: string, status: number, code?: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** JSON request that throws the server's own message. */
export async function request<T = any>(url: string, init: RequestInit & { json?: unknown; key?: string } = {}): Promise<T> {
  const { json, key, headers, ...rest } = init;
  const res = await fetch(url, {
    ...rest,
    headers: { ...(json !== undefined ? { "Content-Type": "application/json" } : {}), ...(key ? { "Idempotency-Key": key } : {}), ...(headers || {}) },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new RequestError(data.error || `Request failed (${res.status})`, res.status, data.code);
  return data as T;
}

/** Keeps the browser clock in line with the server's so countdowns don't drift on wrong device clocks. */
export function useServerOffset(serverTime?: string) {
  const [offset, setOffset] = useState(0);
  useEffect(() => {
    if (serverTime) setOffset(new Date(serverTime).getTime() - Date.now());
  }, [serverTime]);
  return offset;
}

export function useNow(offset = 0, everyMs = 1000) {
  const [now, setNow] = useState(() => Date.now() + offset);
  useEffect(() => {
    setNow(Date.now() + offset);
    const t = setInterval(() => setNow(Date.now() + offset), everyMs);
    return () => clearInterval(t);
  }, [offset, everyMs]);
  return now;
}

export function splitDuration(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  return { d: Math.floor(s / 86400), h: Math.floor((s % 86400) / 3600), m: Math.floor((s % 3600) / 60), s: s % 60 };
}

export function formatRemaining(ms: number) {
  if (ms <= 0) return "Ended";
  const { d, h, m, s } = splitDuration(ms);
  if (d > 0) return `${d}d ${h}h ${m}m`;
  if (h > 0) return `${h}h ${m}m ${String(s).padStart(2, "0")}s`;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

/** Live countdown text. Turns urgent in the last 5 minutes. */
export function Countdown({ to, offset = 0, className, prefix }: { to: string; offset?: number; className?: string; prefix?: string }) {
  const now = useNow(offset);
  const ms = new Date(to).getTime() - now;
  return (
    <span className={cn("tabular", ms > 0 && ms < 5 * 60_000 && "text-destructive", className)} aria-live={ms < 60_000 ? "polite" : "off"}>
      {prefix}{formatRemaining(ms)}
    </span>
  );
}

/** "2h 5m"-style time left until `to`, ticking once a minute. */
export function Remaining({ to }: { to: string }) {
  const now = useNow(0, 30_000);
  return <>{formatRemaining(new Date(to).getTime() - now)}</>;
}

const STATUS_TONE: Record<AuctionStatus, string> = {
  DRAFT: "bg-mist text-slate-text",
  SCHEDULED: "bg-haze text-electric-deep",
  ACTIVE: "bg-verified-soft text-verified",
  PAUSED: "bg-warning-soft text-warning",
  ENDED: "bg-warning-soft text-warning",
  PENDING_SALE: "bg-haze text-electric-deep",
  SOLD: "bg-verified-soft text-verified",
  UNSOLD: "bg-mist text-slate-text",
  CANCELLED: "bg-danger-soft text-destructive",
};

export function AuctionStatusPill({ status, className }: { status: AuctionStatus; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-bold", STATUS_TONE[status], className)}>
      {status === "ACTIVE" && <span className="size-1.5 animate-pulse rounded-full bg-verified" aria-hidden />}
      {AUCTION_STATUS_LABEL[status]}
    </span>
  );
}

export function Pill({ tone = "neutral", children, className }: { tone?: "good" | "warn" | "bad" | "info" | "neutral"; children: React.ReactNode; className?: string }) {
  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-bold",
      tone === "good" && "bg-verified-soft text-verified",
      tone === "warn" && "bg-warning-soft text-warning",
      tone === "bad" && "bg-danger-soft text-destructive",
      tone === "info" && "bg-haze text-electric-deep",
      tone === "neutral" && "bg-mist text-slate-text",
      className
    )}>{children}</span>
  );
}

export function Stat({ label, value, hint, tone }: { label: string; value: React.ReactNode; hint?: React.ReactNode; tone?: "good" | "warn" | "info" }) {
  return (
    <div className="min-w-0 rounded-2xl border border-hairline bg-white p-4 shadow-soft">
      <p className="text-xs font-semibold text-slate-text">{label}</p>
      <p className={cn("mt-1 truncate text-xl font-extrabold tabular text-night", tone === "good" && "text-verified", tone === "warn" && "text-warning", tone === "info" && "text-electric")}>{value}</p>
      {hint && <p className="mt-0.5 text-xs text-slate-text">{hint}</p>}
    </div>
  );
}

export const taka = (n: number | null | undefined) => (n || n === 0 ? formatTaka(n) : "—");

/** Polls `load` every `ms` while the tab is visible; stops when unmounted. */
export function usePolling(load: () => Promise<void> | void, ms: number, enabled = true) {
  const ref = useRef(load);
  useEffect(() => {
    ref.current = load;
  }, [load]);
  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    const tick = () => {
      if (!stopped && document.visibilityState === "visible") void ref.current();
    };
    const t = setInterval(tick, ms);
    document.addEventListener("visibilitychange", tick);
    return () => {
      stopped = true;
      clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [ms, enabled]);
}

/** Parses "23,00,000", "2300000" or "23 lakh" into taka. */
export function parseTaka(input: string): number | null {
  const s = input.trim().toLowerCase();
  if (!s) return null;
  const lakh = /^([\d.]+)\s*(lakh|lac|l)$/.exec(s);
  if (lakh) return Math.round(Number(lakh[1]) * 100_000);
  const crore = /^([\d.]+)\s*(crore|cr)$/.exec(s);
  if (crore) return Math.round(Number(crore[1]) * 10_000_000);
  const n = Number(s.replace(/[,\s৳]/g, ""));
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}
