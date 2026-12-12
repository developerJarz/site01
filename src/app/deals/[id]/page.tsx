"use client";

import { useEffect, useState, use } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ShieldCheck,
  CheckCircle2,
  Clock,
  Phone,
  MessageCircle,
  FileText,
  AlertTriangle,
  ArrowRight,
  Car,
  DollarSign,
  Calendar,
  MapPin,
  Lock,
  ChevronRight,
  UserCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { PageLoader } from "@/components/ui/brand-loader";
import { formatLakh, formatTaka, timeAgo } from "@/lib/utils";

interface DealData {
  deal: {
    _id: string;
    agreedPrice: number;
    status:
      | "offer_accepted"
      | "inspection_scheduled"
      | "document_verification"
      | "payment_transfer"
      | "completed"
      | "cancelled";
    inspectionDate?: string;
    inspectionLocation?: string;
    notes?: string;
    timeline: {
      status: string;
      date: string;
      note: string;
      updatedBy: string;
    }[];
    listingId: {
      _id: string;
      title: string;
      slug: string;
      price: number;
      images: string[];
      location: string;
      make: string;
      model: string;
      year: number;
      mileage: number;
      fuelType: string;
      transmission: string;
      registrationNumberMasked?: string;
      chassisNumber?: string;
      ownerAuthorityVerified?: boolean;
      paperVerified?: boolean;
      inspection?: {
        inspected: boolean;
        overallScore?: number;
      };
    };
    sellerId: {
      _id: string;
      name: string;
      email: string;
      phone?: string;
      whatsappNumber?: string;
      avatar?: string;
      identityStatus?: string;
    };
    buyerId: {
      _id: string;
      name: string;
      email: string;
      phone?: string;
      whatsappNumber?: string;
      avatar?: string;
      identityStatus?: string;
      bidderNumber?: number;
    };
  };
  viewerRole: "seller" | "buyer" | "staff";
}

const STEPS = [
  { key: "offer_accepted", title: "1. Offer Accepted", desc: "Terms agreed by both parties" },
  { key: "inspection_scheduled", title: "2. Physical Inspection", desc: "Test drive & mechanical check" },
  { key: "document_verification", title: "3. BRTA Verification", desc: "Form 34/35 & smart card check" },
  { key: "payment_transfer", title: "4. Secure Payment", desc: "Bank Pay Order / Cheque handover" },
  { key: "completed", title: "5. Deal Completed", desc: "Vehicle & papers delivered" },
];

export default function SafeDealRoomPage(props: { params: Promise<{ id: string }> }) {
  const params = use(props.params);
  const router = useRouter();
  const [data, setData] = useState<DealData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [actionBusy, setActionBusy] = useState(false);
  const [updateNote, setUpdateNote] = useState("");

  const loadDeal = async () => {
    try {
      setLoading(true);
      const res = await fetch(`/api/deals/${params.id}`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to load deal room.");
      setData(json);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDeal();
  }, [params.id]);

  const updateStatus = async (nextStatus: string, noteText: string) => {
    if (!confirm(`Update transaction state to "${nextStatus.replace(/_/g, " ")}"?`)) return;
    setActionBusy(true);
    try {
      const res = await fetch(`/api/deals/${params.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: nextStatus,
          note: noteText,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || "Failed to update deal status.");
      setUpdateNote("");
      loadDeal();
    } catch (e: any) {
      alert(e.message);
    } finally {
      setActionBusy(false);
    }
  };

  if (loading) return <PageLoader />;

  if (error || !data) {
    return (
      <div className="mx-auto max-w-xl p-8 text-center">
        <AlertTriangle className="mx-auto text-destructive" size={40} />
        <h2 className="mt-4 text-xl font-bold text-night">Safe Deal Room Unavailable</h2>
        <p className="mt-2 text-sm text-slate-text">{error || "Could not load deal details."}</p>
        <Button className="mt-5" onClick={() => router.push("/dashboard")}>
          Back to Dashboard
        </Button>
      </div>
    );
  }

  const { deal, viewerRole } = data;
  const isSeller = viewerRole === "seller";
  const partner = isSeller ? deal.buyerId : deal.sellerId;
  const partnerRoleLabel = isSeller ? "Buyer" : "Seller";

  // Calculate current active step index
  const currentStepIdx = STEPS.findIndex((s) => s.key === deal.status);
  const activeStepIdx = currentStepIdx === -1 ? 0 : currentStepIdx;

  return (
    <div className="min-h-screen bg-mist/30 pb-16">
      {/* Top Banner */}
      <section className="border-b border-hairline bg-white">
        <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-3">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-verified-soft text-verified shadow-glow">
                <ShieldCheck size={26} />
              </span>
              <div>
                <div className="flex items-center gap-2">
                  <span className="rounded-full bg-verified/10 px-2.5 py-0.5 text-xs font-bold text-verified">
                    Safe Deal Room #DL-{deal._id.slice(-6).toUpperCase()}
                  </span>
                  <span className="text-xs font-semibold text-slate-text">Supervised Transaction</span>
                </div>
                <h1 className="mt-1 text-2xl font-black text-night sm:text-3xl">
                  {deal.listingId?.title || "Car Transaction"}
                </h1>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <div className="text-right">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-text">Agreed Deal Price</p>
                <p className="text-2xl font-black text-electric">{formatTaka(deal.agreedPrice)}</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <div className="mx-auto max-w-6xl px-4 pt-8 sm:px-6">
        {/* Deal Progress Stepper */}
        <div className="mb-8 rounded-3xl border border-hairline bg-white p-6 shadow-soft">
          <h2 className="text-sm font-bold uppercase tracking-wider text-slate-text mb-6">
            Transaction Stage Progress
          </h2>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-5">
            {STEPS.map((step, idx) => {
              const isPast = idx < activeStepIdx;
              const isCurrent = idx === activeStepIdx;
              return (
                <div
                  key={step.key}
                  className={`relative flex flex-col justify-between rounded-2xl p-4 transition-all ${
                    isCurrent
                      ? "border-2 border-electric bg-electric/5 shadow-soft"
                      : isPast
                      ? "border border-verified/30 bg-verified-soft/40"
                      : "border border-hairline bg-mist/40 opacity-70"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span
                      className={`flex size-7 items-center justify-center rounded-full text-xs font-bold ${
                        isPast
                          ? "bg-verified text-white"
                          : isCurrent
                          ? "bg-electric text-white"
                          : "bg-slate-200 text-slate-600"
                      }`}
                    >
                      {isPast ? <CheckCircle2 size={16} /> : idx + 1}
                    </span>
                    {isCurrent && (
                      <span className="rounded-full bg-electric px-2 py-0.5 text-[10px] font-bold text-white">
                        Current
                      </span>
                    )}
                  </div>
                  <div className="mt-3">
                    <p className="text-xs font-bold text-night">{step.title}</p>
                    <p className="text-[11px] text-slate-text mt-0.5">{step.desc}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Main 2-Column Content */}
        <div className="grid gap-8 lg:grid-cols-[1fr_24rem]">
          {/* Left Column: Vehicle & Actions */}
          <div className="space-y-6">
            {/* Vehicle Summary Card */}
            <div className="rounded-3xl border border-hairline bg-white p-6 shadow-soft">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
                <div className="relative aspect-[4/3] w-full shrink-0 overflow-hidden rounded-2xl bg-mist sm:w-48">
                  {deal.listingId?.images?.[0] ? (
                    <Image
                      src={deal.listingId.images[0]}
                      alt={deal.listingId.title}
                      fill
                      className="object-cover"
                    />
                  ) : (
                    <Car size={32} className="m-auto text-slate-text" />
                  )}
                </div>

                <div className="min-w-0 grow">
                  <div className="flex flex-wrap items-center gap-2">
                    {deal.listingId?.paperVerified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-verified-soft px-2.5 py-0.5 text-xs font-bold text-verified">
                        <ShieldCheck size={13} /> Papers Verified
                      </span>
                    )}
                    {deal.listingId?.ownerAuthorityVerified && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-electric/10 px-2.5 py-0.5 text-xs font-bold text-electric">
                        <UserCheck size={13} /> Authority Verified
                      </span>
                    )}
                  </div>

                  <Link
                    href={`/cars/${deal.listingId?.slug}`}
                    target="_blank"
                    className="mt-2 block text-lg font-bold text-night hover:text-electric transition-colors"
                  >
                    {deal.listingId?.title}
                  </Link>

                  <div className="mt-3 grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
                    <div className="rounded-xl bg-mist p-2">
                      <span className="text-slate-text">Registration:</span>
                      <p className="font-mono font-bold text-night">
                        {deal.listingId?.registrationNumberMasked || "Masked"}
                      </p>
                    </div>
                    <div className="rounded-xl bg-mist p-2">
                      <span className="text-slate-text">Year / Mileage:</span>
                      <p className="font-bold text-night">
                        {deal.listingId?.year} • {deal.listingId?.mileage?.toLocaleString("en-IN")} km
                      </p>
                    </div>
                    <div className="rounded-xl bg-mist p-2">
                      <span className="text-slate-text">Location:</span>
                      <p className="font-bold text-night">{deal.listingId?.location}</p>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Advance Transaction Actions */}
            <div className="rounded-3xl border border-hairline bg-white p-6 shadow-soft">
              <h3 className="text-base font-bold text-night mb-2">Transaction Controls</h3>
              <p className="text-xs text-slate-text mb-4">
                Advance the deal through each milestone as physical inspection and paper verifications are completed.
              </p>

              <div className="flex flex-wrap gap-2.5">
                {deal.status === "offer_accepted" && (
                  <Button
                    onClick={() =>
                      updateStatus(
                        "inspection_scheduled",
                        "Physical inspection scheduled between buyer and seller."
                      )
                    }
                    disabled={actionBusy}
                    className="text-xs"
                  >
                    Mark Inspection Scheduled
                  </Button>
                )}

                {deal.status === "inspection_scheduled" && (
                  <Button
                    onClick={() =>
                      updateStatus(
                        "document_verification",
                        "Physical inspection completed. Proceeding to BRTA paper verification."
                      )
                    }
                    disabled={actionBusy}
                    className="text-xs bg-electric"
                  >
                    Mark Inspection Passed → Verify Papers
                  </Button>
                )}

                {deal.status === "document_verification" && (
                  <Button
                    onClick={() =>
                      updateStatus(
                        "payment_transfer",
                        "BRTA documents confirmed genuine. Proceeding to Bank Pay Order / payment handover."
                      )
                    }
                    disabled={actionBusy}
                    className="text-xs bg-electric"
                  >
                    Confirm Papers Verified → Proceed to Payment
                  </Button>
                )}

                {deal.status === "payment_transfer" && (
                  <Button
                    onClick={() =>
                      updateStatus(
                        "completed",
                        "Payment received and vehicle handed over. Transaction successfully concluded!"
                      )
                    }
                    disabled={actionBusy}
                    className="text-xs bg-verified hover:bg-verified-deep text-white"
                  >
                    <CheckCircle2 size={15} className="mr-1.5" /> Mark Deal Completed &amp; Handed Over
                  </Button>
                )}

                {deal.status !== "completed" && deal.status !== "cancelled" && (
                  <Button
                    variant="secondary"
                    className="text-xs text-destructive hover:bg-danger-soft"
                    onClick={() =>
                      updateStatus("cancelled", "Deal cancelled by mutual agreement or failed inspection.")
                    }
                    disabled={actionBusy}
                  >
                    Cancel Deal
                  </Button>
                )}
              </div>
            </div>

            {/* Bangladesh BRTA Document & Safe Handover Checklist */}
            <div className="rounded-3xl border border-hairline bg-gradient-to-br from-mist/50 via-white to-haze/50 p-6 shadow-soft">
              <div className="flex items-center gap-2 mb-3">
                <FileText className="text-electric" size={20} />
                <h3 className="text-base font-bold text-night">Bangladesh Safe Vehicle Handover Checklist</h3>
              </div>
              <p className="text-xs text-slate-text mb-4">
                Follow these legal steps required by Bangladesh Road Transport Authority (BRTA) for a secure ownership transfer:
              </p>

              <div className="space-y-3 text-xs">
                <div className="flex items-start gap-3 rounded-2xl bg-white p-3 border border-hairline">
                  <CheckCircle2 size={16} className="text-verified shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-night">BRTA Form 34 &amp; Form 35:</strong> Signed intimation of transfer by both transferor (seller) and transferee (buyer).
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-2xl bg-white p-3 border border-hairline">
                  <CheckCircle2 size={16} className="text-verified shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-night">৳300 Non-Judicial Stamp Baynama (Deed of Sale):</strong> Executed contract detailing vehicle registration, engine, chassis, sale price, and date of handover.
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-2xl bg-white p-3 border border-hairline">
                  <CheckCircle2 size={16} className="text-verified shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-night">Original Registration Smart Card &amp; Tax Token:</strong> Verify original chip card matches chassis number, and tax token/fitness certificates are valid.
                  </div>
                </div>

                <div className="flex items-start gap-3 rounded-2xl bg-white p-3 border border-hairline">
                  <CheckCircle2 size={16} className="text-verified shrink-0 mt-0.5" />
                  <div>
                    <strong className="text-night">Secure Bank Pay Order:</strong> Never carry large amounts of cash. Use a Bank Pay Order or Account Payee Cheque made out directly to the vehicle owner.
                  </div>
                </div>
              </div>
            </div>

            {/* Audit Timeline */}
            <div className="rounded-3xl border border-hairline bg-white p-6 shadow-soft">
              <h3 className="text-base font-bold text-night mb-4">Deal Room Activity Log</h3>
              <div className="space-y-4">
                {deal.timeline?.map((event, idx) => (
                  <div key={idx} className="flex gap-3 text-xs">
                    <span className="size-2 rounded-full bg-electric mt-1.5 shrink-0" />
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-night">{event.status}</span>
                        <span className="text-slate-text">{timeAgo(event.date)}</span>
                        <span className="rounded bg-mist px-1.5 py-0.2 text-[10px] uppercase font-bold text-slate-text">
                          {event.updatedBy}
                        </span>
                      </div>
                      <p className="mt-1 text-slate-text">{event.note}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Right Column: Counterparty Verified Profile */}
          <div className="space-y-6">
            <div className="rounded-3xl border border-hairline bg-white p-6 shadow-soft">
              <span className="eyebrow">Verified Counterparty</span>
              <h3 className="text-lg font-bold text-night mt-1">{partnerRoleLabel} Contact</h3>

              <div className="mt-5 flex items-center gap-3">
                <div className="flex size-14 items-center justify-center rounded-2xl bg-haze text-electric font-black text-xl shadow-glow">
                  {partner?.name ? partner.name.charAt(0).toUpperCase() : "U"}
                </div>
                <div>
                  <h4 className="font-bold text-night">{partner?.name || "Verified Member"}</h4>
                  <p className="text-xs text-slate-text">{partner?.email}</p>
                  <span className="mt-1 inline-flex items-center gap-1 text-[11px] font-bold text-verified">
                    <ShieldCheck size={13} /> NID Verified Member
                  </span>
                </div>
              </div>

              <div className="mt-5 space-y-3 border-t border-hairline pt-4">
                {partner?.phone ? (
                  <div className="flex items-center justify-between rounded-2xl bg-mist p-3 text-xs">
                    <span className="text-slate-text flex items-center gap-1.5">
                      <Phone size={14} className="text-electric" /> Phone
                    </span>
                    <a
                      href={`tel:${partner.phone}`}
                      className="font-mono font-bold text-night hover:text-electric transition-colors"
                    >
                      {partner.phone}
                    </a>
                  </div>
                ) : (
                  <p className="text-xs text-slate-text">Phone shared upon confirmation.</p>
                )}

                {partner?.whatsappNumber || partner?.phone ? (
                  <a
                    href={`https://wa.me/${(partner?.whatsappNumber || partner?.phone || "").replace(/\D/g, "")}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#25D366] px-4 py-3 text-xs font-bold text-white shadow-soft transition-transform hover:scale-[1.02]"
                  >
                    <MessageCircle size={16} /> Open WhatsApp Chat
                  </a>
                ) : null}

                {partner?.phone && (
                  <a
                    href={`tel:${partner.phone}`}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-night px-4 py-3 text-xs font-bold text-white shadow-soft transition-transform hover:scale-[1.02]"
                  >
                    <Phone size={16} /> Call {partnerRoleLabel} Directly
                  </a>
                )}
              </div>
            </div>

            {/* Safety Notice */}
            <div className="rounded-3xl border border-hairline bg-gradient-to-br from-mist to-haze p-5 text-xs text-slate-text">
              <div className="flex items-center gap-2 font-bold text-night mb-1.5">
                <Lock size={15} className="text-electric" /> Supervised Safe Deal
              </div>
              All interactions, price agreements, and milestone events in this Deal Room are recorded on the CarHat
              Bangladesh trust registry. Never transfer money without inspecting vehicle documents and chassis numbers.
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
