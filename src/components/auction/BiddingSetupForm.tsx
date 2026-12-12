"use client";

import { useMemo, useState } from "react";
import { Gavel, Info, Loader2, Lock } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/page";
import { cn } from "@/lib/utils";
import { parseTaka, request, taka } from "./shared";

export type SaleMode = "fixed" | "auction" | "both";

export interface ExistingConfig {
  _id: string;
  startingPrice: number;
  minIncrement: number;
  reservePrice: number | null;
  startsAt: string;
  endsAt: string;
  autoExtend: { enabled: boolean; windowSeconds: number; extendSeconds: number } | null;
  directOffersEnabled: boolean;
  requireVerification: boolean;
  terms: string;
  status: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
/** A Date as the value of <input type="datetime-local"> in the browser's own time zone. */
export const toLocalInput = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const DURATIONS = [
  { label: "1 day", h: 24 }, { label: "3 days", h: 72 }, { label: "5 days", h: 120 }, { label: "7 days", h: 168 },
];

/**
 * Turns bidding on (or edits it before the first bid) for one listing. All amounts are BDT. The
 * server re-validates everything; nothing here is trusted.
 */
export function BiddingSetupForm({ listingId, askingPrice, existing, onSaved, onCancel, initialMode = "auction", fixedLabel }: {
  listingId: string;
  askingPrice: number;
  existing?: ExistingConfig | null;
  initialMode?: SaleMode;
  /** Button text for confirming "Normal listing only" (shown only when given). */
  fixedLabel?: string;
  onSaved: () => void | Promise<void>;
  onCancel?: () => void;
}) {
  const now = useMemo(() => new Date(), []);
  const [mode, setMode] = useState<SaleMode>(existing ? (existing.directOffersEnabled ? "both" : "auction") : initialMode);
  const [startingPrice, setStartingPrice] = useState(existing ? String(existing.startingPrice) : String(Math.round((askingPrice * 0.85) / 10_000) * 10_000));
  const [minIncrement, setMinIncrement] = useState(existing ? String(existing.minIncrement) : askingPrice >= 3_000_000 ? "25000" : "10000");
  const [reservePrice, setReservePrice] = useState(existing?.reservePrice ? String(existing.reservePrice) : "");
  const [startNow, setStartNow] = useState(!existing || new Date(existing.startsAt) <= now);
  const [startsAt, setStartsAt] = useState(existing ? toLocalInput(new Date(existing.startsAt)) : toLocalInput(new Date(now.getTime() + 3600_000)));
  const [endsAt, setEndsAt] = useState(existing ? toLocalInput(new Date(existing.endsAt)) : toLocalInput(new Date(now.getTime() + 72 * 3600_000)));
  const [autoExtend, setAutoExtend] = useState(existing?.autoExtend?.enabled ?? true);
  const [windowMin, setWindowMin] = useState(String(Math.round((existing?.autoExtend?.windowSeconds ?? 120) / 60)));
  const [extendMin, setExtendMin] = useState(String(Math.round((existing?.autoExtend?.extendSeconds ?? 120) / 60)));
  const [requireVerification, setRequireVerification] = useState(existing?.requireVerification ?? true);
  const [terms, setTerms] = useState(existing?.terms ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const start = startNow ? new Date() : new Date(startsAt);
  const setDuration = (h: number) => setEndsAt(toLocalInput(new Date(start.getTime() + h * 3600_000)));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (mode === "fixed") return onCancel?.();
    const sp = parseTaka(startingPrice);
    const inc = parseTaka(minIncrement);
    const rp = reservePrice.trim() ? parseTaka(reservePrice) : null;
    if (!sp) return setError("Enter a starting bid in taka.");
    if (!inc) return setError("Enter the minimum increment in taka.");
    if (reservePrice.trim() && !rp) return setError("Enter the reserve price in taka, or leave it empty.");
    const end = new Date(endsAt);
    if (Number.isNaN(end.getTime())) return setError("Choose when bidding ends.");
    const config = {
      startingPrice: sp, minIncrement: inc, reservePrice: rp, startsAt: start.toISOString(), endsAt: end.toISOString(),
      autoExtend: { enabled: autoExtend, windowSeconds: Number(windowMin) * 60, extendSeconds: Number(extendMin) * 60, maxExtensions: 20 },
      directOffersEnabled: mode === "both", requireVerification, terms,
    };
    setBusy(true);
    try {
      if (existing) await request(`/api/auctions/${existing._id}`, { method: "PATCH", json: { config } });
      else await request("/api/auctions", { method: "POST", json: { listingId, ...config } });
      await onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save the bidding settings.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6" noValidate>
      <fieldset>
        <legend className="text-base font-extrabold text-night">Enable bidding on this car?</legend>
        <div className="mt-3 grid gap-3 md:grid-cols-3">
          {([
            ["fixed", "Normal listing only", "Buyers contact you at your asking price. Nothing changes."],
            ["auction", "Enable bidding", "Verified buyers bid against each other until the end time."],
            ["both", "Bidding + direct offers", "Buyers can also send you a private offer at any time."],
          ] as const).map(([value, title, body]) => (
            <label key={value} className={cn("flex cursor-pointer flex-col gap-1 rounded-2xl border p-4 transition", mode === value ? "border-electric bg-haze" : "border-hairline hover:border-electric/40")}>
              <span className="flex items-center gap-2 text-sm font-bold text-night">
                <input type="radio" name="mode" value={value} checked={mode === value} onChange={() => setMode(value)} className="size-4 accent-[var(--color-electric)]" />
                {title}
              </span>
              <span className="text-xs text-slate-text">{body}</span>
            </label>
          ))}
        </div>
      </fieldset>

      {mode !== "fixed" && (
        <>
          <fieldset className="grid gap-4 md:grid-cols-3">
            <legend className="mb-3 text-base font-extrabold text-night">Prices (BDT)</legend>
            <Money id="sp" label="Starting bid" value={startingPrice} onChange={setStartingPrice} hint={`Asking price is ${taka(askingPrice)}`} />
            <Money id="inc" label="Minimum increment" value={minIncrement} onChange={setMinIncrement} hint="Each new bid must beat the last by at least this" />
            <Money id="rp" label="Reserve price (optional, private)" value={reservePrice} onChange={setReservePrice}
              hint="Buyers only see whether it's met, never the amount" icon={<Lock size={13} aria-hidden />} />
          </fieldset>

          <fieldset className="space-y-4">
            <legend className="mb-3 text-base font-extrabold text-night">Timing</legend>
            <label className="flex items-center gap-2.5 text-sm font-semibold text-night">
              <input type="checkbox" checked={startNow} onChange={(e) => setStartNow(e.target.checked)} className="size-4 accent-[var(--color-electric)]" />
              Start as soon as the car is live
            </label>
            <div className="grid gap-4 md:grid-cols-2">
              {!startNow && (
                <div>
                  <label htmlFor="starts" className="text-sm font-semibold">Bidding starts</label>
                  <input id="starts" type="datetime-local" className="field mt-1.5 h-11 w-full" value={startsAt} min={toLocalInput(now)} onChange={(e) => setStartsAt(e.target.value)} />
                </div>
              )}
              <div>
                <label htmlFor="ends" className="text-sm font-semibold">Bidding ends</label>
                <input id="ends" type="datetime-local" className="field mt-1.5 h-11 w-full" value={endsAt} min={toLocalInput(now)} onChange={(e) => setEndsAt(e.target.value)} />
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {DURATIONS.map((d) => (
                    <button key={d.h} type="button" onClick={() => setDuration(d.h)} className="rounded-full border border-hairline px-3 py-1 text-xs font-bold text-night hover:border-electric hover:text-electric">{d.label}</button>
                  ))}
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-hairline p-4">
              <label className="flex items-center gap-2.5 text-sm font-bold text-night">
                <input type="checkbox" checked={autoExtend} onChange={(e) => setAutoExtend(e.target.checked)} className="size-4 accent-[var(--color-electric)]" />
                Extend automatically when someone bids at the last minute
              </label>
              {autoExtend && (
                <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-slate-text">
                  A bid in the final
                  <select aria-label="Closing window in minutes" className="field h-9 w-20" value={windowMin} onChange={(e) => setWindowMin(e.target.value)}>
                    {[1, 2, 3, 5, 10].map((m) => <option key={m} value={m}>{m} min</option>)}
                  </select>
                  adds
                  <select aria-label="Extension in minutes" className="field h-9 w-20" value={extendMin} onChange={(e) => setExtendMin(e.target.value)}>
                    {[1, 2, 3, 5, 10].map((m) => <option key={m} value={m}>{m} min</option>)}
                  </select>
                  to the clock (up to 20 times).
                </div>
              )}
            </div>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="mb-3 text-base font-extrabold text-night">Who can bid</legend>
            <label className="flex items-start gap-2.5 text-sm text-night">
              <input type="checkbox" checked={requireVerification} onChange={(e) => setRequireVerification(e.target.checked)} className="mt-0.5 size-4 accent-[var(--color-electric)]" />
              <span><span className="font-bold">Only buyers verified by CarHat</span> (NID or driving licence checked by our team). Recommended.</span>
            </label>
            <div>
              <label htmlFor="terms" className="text-sm font-semibold">Bidding terms (optional)</label>
              <textarea id="terms" rows={4} maxLength={3000} className="field mt-1.5 w-full py-2.5" value={terms} onChange={(e) => setTerms(e.target.value)}
                placeholder="E.g. Inspection at Mirpur only. Winner should confirm within 48 hours. Car sold as seen." />
            </div>
          </fieldset>

          <p className="flex items-start gap-2 rounded-2xl bg-mist p-4 text-[13px] text-slate-text">
            <Info size={15} className="mt-0.5 shrink-0 text-electric" aria-hidden />
            Once the first bid arrives, prices, timing and the reserve are locked, so nobody can change the rules mid-auction. When bidding closes you review the highest bid and choose whether to accept it.
          </p>
        </>
      )}

      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap justify-end gap-2">
        {onCancel && !fixedLabel && <Button type="button" variant="secondary" onClick={onCancel} disabled={busy}>Cancel</Button>}
        {mode === "fixed" && fixedLabel && <Button type="button" onClick={onCancel}>{fixedLabel}</Button>}
        {mode !== "fixed" && (
          <Button type="submit" disabled={busy}>
            {busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Saving…</> : <><Gavel size={16} aria-hidden /> {existing ? "Save settings" : "Start bidding"}</>}
          </Button>
        )}
      </div>
    </form>
  );
}

function Money({ id, label, value, onChange, hint, icon }: { id: string; label: string; value: string; onChange: (v: string) => void; hint?: string; icon?: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="flex items-center gap-1.5 text-sm font-semibold text-night">{icon}{label}</label>
      <div className="relative mt-1.5">
        <span className="pointer-events-none absolute inset-y-0 left-3.5 flex items-center text-sm font-bold text-slate-text">৳</span>
        <input id={id} inputMode="numeric" className="field h-11 w-full pl-8 tabular" value={value} onChange={(e) => onChange(e.target.value)} />
      </div>
      {hint && <p className="mt-1 text-xs text-slate-text">{hint}</p>}
    </div>
  );
}
