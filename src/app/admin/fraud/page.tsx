"use client";

import { useEffect, useState, useCallback } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Eye,
  Trash2,
  Search,
  ExternalLink,
  ShieldAlert,
  Car,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { timeAgo } from "@/lib/utils";

interface FraudItem {
  _id: string;
  reason: string;
  description: string;
  status: "pending" | "resolved" | "dismissed";
  adminNotes?: string;
  createdAt: string;
  listingId: {
    _id: string;
    title: string;
    slug: string;
    price: number;
    images: string[];
    status: string;
    location: string;
  };
  reporterId?: {
    _id: string;
    name: string;
    email: string;
  };
}

export default function AdminFraudReportsPage() {
  const [reports, setReports] = useState<FraudItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTab, setActiveTab] = useState<"pending" | "resolved" | "dismissed" | "all">("pending");
  const [search, setSearch] = useState("");
  const [actionBusy, setActionBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ text: string; tone: "success" | "error" } | null>(null);

  const loadReports = useCallback(async () => {
    try {
      setLoading(true);
      const url = activeTab === "all" ? "/api/admin/fraud" : `/api/admin/fraud?status=${activeTab}`;
      const res = await fetch(url);
      if (res.ok) {
        const d = await res.json();
        setReports(d.reports || []);
      }
    } catch (e) {
      console.error("Failed to load reports", e);
    } finally {
      setLoading(false);
    }
  }, [activeTab]);

  useEffect(() => {
    loadReports();
  }, [loadReports]);

  const handleAction = async (
    reportId: string,
    action: "resolve" | "dismiss" | "remove_listing",
    notes?: string
  ) => {
    const confirmText =
      action === "remove_listing"
        ? "Remove this listing from the marketplace immediately?"
        : action === "dismiss"
        ? "Dismiss this fraud report?"
        : "Mark this report as resolved?";

    if (!confirm(confirmText)) return;

    setActionBusy(reportId);
    setNotice(null);
    try {
      const res = await fetch("/api/admin/fraud", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reportId, action, adminNotes: notes }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Action failed.");

      setNotice({ text: data.message || "Updated successfully.", tone: "success" });
      loadReports();
    } catch (e: any) {
      setNotice({ text: e.message, tone: "error" });
    } finally {
      setActionBusy(null);
    }
  };

  const filtered = reports.filter((r) => {
    if (!search.trim()) return true;
    const q = search.toLowerCase();
    return (
      r.listingId?.title?.toLowerCase().includes(q) ||
      r.reason?.toLowerCase().includes(q) ||
      r.reporterId?.name?.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-6 p-6">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex size-9 items-center justify-center rounded-xl bg-danger-soft text-destructive">
              <ShieldAlert size={22} />
            </span>
            <h1 className="text-2xl font-black tracking-tight text-night">Fraud &amp; Suspicious Reports</h1>
          </div>
          <p className="mt-1 text-sm text-slate-text">
            Investigate community-flagged vehicles, fake documents, brokers posing as owners, and price anomalies.
          </p>
        </div>

        <Button onClick={() => loadReports()} disabled={loading}>
          Refresh Queue
        </Button>
      </div>

      {notice && (
        <div
          className={`flex items-center gap-3 rounded-2xl p-4 text-sm font-semibold ${
            notice.tone === "success"
              ? "border border-verified/20 bg-verified-soft text-verified"
              : "border border-destructive/20 bg-danger-soft text-destructive"
          }`}
        >
          {notice.tone === "success" ? <CheckCircle2 size={18} /> : <AlertTriangle size={18} />}
          <span>{notice.text}</span>
        </div>
      )}

      {/* Tabs & Search */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex rounded-2xl bg-mist p-1">
          {(["pending", "resolved", "dismissed", "all"] as const).map((t) => (
            <button
              key={t}
              onClick={() => setActiveTab(t)}
              className={`rounded-xl px-4 py-2 text-xs font-bold capitalize transition-colors ${
                activeTab === t ? "bg-white text-night shadow-soft" : "text-slate-text hover:text-night"
              }`}
            >
              {t}
            </button>
          ))}
        </div>

        <div className="relative w-full sm:w-72">
          <Search size={16} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-text" />
          <input
            type="text"
            placeholder="Search report reason, vehicle..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="field w-full pl-9 text-xs"
          />
        </div>
      </div>

      {/* Reports List */}
      {loading ? (
        <div className="space-y-3">
          {Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="skeleton h-24 rounded-3xl" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="rounded-3xl border border-hairline bg-white p-12 text-center shadow-soft">
          <ShieldAlert size={36} className="mx-auto text-slate-text opacity-40" />
          <h3 className="mt-3 text-lg font-bold text-night">No reports found</h3>
          <p className="mt-1 text-sm text-slate-text">
            {activeTab === "pending"
              ? "All clear! There are no unresolved fraud reports in the queue."
              : `No reports with status “${activeTab}”.`}
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((r) => (
            <div
              key={r._id}
              className="rounded-3xl border border-hairline bg-white p-5 shadow-soft transition-all hover:border-destructive/30"
            >
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-4">
                  <div className="relative size-16 shrink-0 overflow-hidden rounded-2xl bg-mist">
                    {r.listingId?.images?.[0] ? (
                      <Image
                        src={r.listingId.images[0]}
                        alt={r.listingId.title || "Listing"}
                        fill
                        className="object-cover"
                      />
                    ) : (
                      <Car size={24} className="m-auto text-slate-text" />
                    )}
                  </div>

                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-full bg-danger-soft px-2.5 py-0.5 text-xs font-bold text-destructive capitalize">
                        {r.reason.replace(/_/g, " ")}
                      </span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold uppercase ${
                          r.status === "pending"
                            ? "bg-warning-soft text-warning"
                            : r.status === "resolved"
                            ? "bg-verified-soft text-verified"
                            : "bg-mist text-slate-text"
                        }`}
                      >
                        {r.status}
                      </span>
                      <span className="text-xs text-slate-text">{timeAgo(r.createdAt)}</span>
                    </div>

                    <Link
                      href={`/cars/${r.listingId?.slug}`}
                      target="_blank"
                      className="mt-1.5 flex items-center gap-1 font-bold text-night hover:text-electric transition-colors"
                    >
                      {r.listingId?.title || "Car Listing"} <ExternalLink size={12} />
                    </Link>

                    <p className="mt-2 text-xs text-slate-text bg-mist/60 rounded-xl p-3">
                      <strong>Report Details:</strong> {r.description}
                    </p>

                    {r.reporterId && (
                      <p className="mt-2 text-[11px] text-slate-text">
                        Reported by: <strong>{r.reporterId.name}</strong> ({r.reporterId.email})
                      </p>
                    )}
                  </div>
                </div>

                {r.status === "pending" && (
                  <div className="flex shrink-0 items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      className="text-xs text-destructive hover:bg-danger-soft border-destructive/20"
                      disabled={actionBusy === r._id}
                      onClick={() => handleAction(r._id, "remove_listing")}
                    >
                      <Trash2 size={13} className="mr-1" /> Take Down Car
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      className="text-xs"
                      disabled={actionBusy === r._id}
                      onClick={() => handleAction(r._id, "dismiss")}
                    >
                      <XCircle size={13} className="mr-1" /> Dismiss
                    </Button>
                    <Button
                      size="sm"
                      className="text-xs bg-verified hover:bg-verified-deep text-white"
                      disabled={actionBusy === r._id}
                      onClick={() => handleAction(r._id, "resolve")}
                    >
                      <CheckCircle2 size={13} className="mr-1" /> Resolve
                    </Button>
                  </div>
                )}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
