"use client";

import { useState } from "react";
import { Flag, AlertTriangle, CheckCircle2, ShieldAlert } from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";

interface ReportListingModalProps {
  listingId: string;
  carTitle: string;
}

const REPORT_REASONS = [
  { value: "fake_vehicle", label: "Fake car listing or vehicle does not exist" },
  { value: "fake_seller", label: "Broker posing as the direct vehicle owner" },
  { value: "wrong_details", label: "Misleading year, mileage or engine condition" },
  { value: "suspected_stolen", label: "Suspected stolen or invalid registration papers" },
  { value: "fake_bidding", label: "Artificial price inflation or fake bids" },
  { value: "misleading_photos", label: "Stolen photos from another website or showroom" },
  { value: "suspicious_payment", label: "Seller demanding advance money before meeting" },
  { value: "other", label: "Other issue" },
];

export function ReportListingModal({ listingId, carTitle }: ReportListingModalProps) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState(REPORT_REASONS[0].value);
  const [details, setDetails] = useState("");
  const [contact, setContact] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!details.trim()) {
      setError("Please describe what is suspicious about this listing.");
      return;
    }

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/reports", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          listingId,
          reason,
          details: details.trim(),
          reporterContact: contact.trim(),
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to submit report.");

      setSubmitted(true);
    } catch (err: any) {
      setError(err.message || "Failed to submit report.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <>
      <button
        onClick={() => {
          setOpen(true);
          setSubmitted(false);
          setError("");
        }}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-text transition hover:text-destructive"
      >
        <Flag size={14} aria-hidden /> Report suspicious listing
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-md sm:rounded-3xl">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <span className="flex size-9 items-center justify-center rounded-xl bg-destructive/10 text-destructive">
                <ShieldAlert size={20} />
              </span>
              <div>
                <DialogTitle className="text-lg font-bold text-night">Report Listing</DialogTitle>
                <DialogDescription className="text-xs text-slate-text">
                  Help the CarHat Trust & Safety team keep Bangladesh car sales authentic.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          {submitted ? (
            <div className="py-6 text-center space-y-3">
              <div className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <CheckCircle2 size={26} />
              </div>
              <h3 className="font-extrabold text-base text-night">Report Received</h3>
              <p className="text-xs text-slate-text leading-relaxed">
                Thank you. Our compliance team has flagged <strong>{carTitle}</strong> and will inspect the seller credentials and car documents.
              </p>
              <Button onClick={() => setOpen(false)} className="mt-4 font-bold" variant="secondary">
                Close
              </Button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-3 space-y-4">
              <div>
                <label className="block text-xs font-bold text-night mb-1.5">Reason for reporting</label>
                <select
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  className="w-full rounded-xl border border-hairline bg-white p-2.5 text-xs text-night outline-none focus:border-electric"
                >
                  {REPORT_REASONS.map((r) => (
                    <option key={r.value} value={r.value}>
                      {r.label}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-bold text-night mb-1.5">
                  Details / Evidence <span className="text-destructive">*</span>
                </label>
                <textarea
                  required
                  rows={3}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  placeholder="Explain why this listing is misleading, suspicious or fake..."
                  className="w-full rounded-xl border border-hairline bg-white p-2.5 text-xs text-night outline-none focus:border-electric"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-night mb-1.5">
                  Your Phone / Email (Optional, for investigation follow-up)
                </label>
                <input
                  type="text"
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder="017xxxxxxxx or your email"
                  className="w-full rounded-xl border border-hairline bg-white p-2.5 text-xs text-night outline-none focus:border-electric"
                />
              </div>

              {error && (
                <div className="flex items-center gap-2 rounded-xl bg-danger-soft p-3 text-xs text-destructive">
                  <AlertTriangle size={15} className="shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <Button type="button" variant="ghost" onClick={() => setOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={loading} className="font-bold">
                  {loading ? "Submitting..." : "Submit Report"}
                </Button>
              </div>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
