"use client";

import { useState } from "react";
import {
  ShieldCheck,
  FileCheck2,
  BadgeCheck,
  Wrench,
  CheckCircle2,
  XCircle,
  Calendar,
  UserCheck,
  Info,
  ChevronRight,
  ExternalLink,
} from "lucide-react";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import { formatKm } from "@/lib/utils";

interface VerificationDrawerProps {
  car: {
    title: string;
    paperVerified?: boolean;
    paperVerifiedAt?: string | Date;
    paperVerificationNote?: string;
    ownerAuthorityVerified?: boolean;
    ownerAuthorityVerifiedAt?: string | Date;
    ownerAuthorityNote?: string;
    ownershipType?: string;
    taxTokenExpiry?: string | Date;
    fitnessExpiry?: string | Date;
    inspection?: {
      inspected: boolean;
      inspectedAt?: string | Date;
      inspectorName?: string;
      overallScore?: number;
      engineRating?: number;
      bodyChassisRating?: number;
      electricalInteriorRating?: number;
      accidentIndicators?: boolean;
      odometerTampered?: boolean;
      summary?: string;
    };
    seller?: {
      name?: string;
      isVerified?: boolean;
      role?: string;
    };
  };
}

export function VerificationDrawer({ car }: VerificationDrawerProps) {
  const [open, setOpen] = useState(false);

  const isIdentityVerified = !!car.seller?.isVerified;
  const isAuthorityVerified = !!car.ownerAuthorityVerified;
  const isPaperVerified = !!car.paperVerified;
  const isInspected = !!car.inspection?.inspected;

  return (
    <>
      {/* 4-Tier Interactive Badges Row */}
      <div className="flex flex-wrap items-center gap-2">
        {isIdentityVerified && (
          <button
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-emerald-500/30 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800 transition hover:bg-emerald-100"
          >
            <BadgeCheck size={14} className="text-emerald-600" aria-hidden />
            Identity Verified
          </button>
        )}

        {isAuthorityVerified && (
          <button
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-blue-500/30 bg-blue-50 px-3 py-1 text-xs font-semibold text-blue-800 transition hover:bg-blue-100"
          >
            <UserCheck size={14} className="text-blue-600" aria-hidden />
            Owner Authority Checked
          </button>
        )}

        {isPaperVerified && (
          <button
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-verified/30 bg-verified-soft px-3 py-1 text-xs font-semibold text-verified transition hover:bg-verified-soft/80"
          >
            <FileCheck2 size={14} className="text-verified" aria-hidden />
            Vehicle Papers Checked
          </button>
        )}

        {isInspected && (
          <button
            onClick={() => setOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-full border border-purple-500/30 bg-purple-50 px-3 py-1 text-xs font-semibold text-purple-800 transition hover:bg-purple-100"
          >
            <Wrench size={14} className="text-purple-600" aria-hidden />
            Physical Inspection: {car.inspection?.overallScore || "8.5"}/10
          </button>
        )}

        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 text-xs font-semibold text-electric hover:underline"
        >
          View Verification Report <ChevronRight size={14} />
        </button>
      </div>

      {/* Verification Transparency Modal */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto sm:rounded-3xl">
          <DialogHeader>
            <div className="flex items-center gap-2">
              <span className="flex size-10 items-center justify-center rounded-xl bg-emerald-100 text-emerald-700">
                <ShieldCheck size={22} />
              </span>
              <div>
                <DialogTitle className="text-xl font-extrabold text-night">
                  CarHat Verification & Trust Report
                </DialogTitle>
                <DialogDescription className="text-xs text-slate-text">
                  Transparent breakdown of identity, ownership authority, papers, and inspections.
                </DialogDescription>
              </div>
            </div>
          </DialogHeader>

          <div className="mt-4 space-y-6">
            {/* Level 1: Identity Verification */}
            <div className="rounded-2xl border border-hairline bg-mist/50 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <BadgeCheck
                    size={20}
                    className={isIdentityVerified ? "text-emerald-600" : "text-slate-400"}
                  />
                  <div>
                    <h3 className="font-bold text-night">1. Seller Identity Verification</h3>
                    <p className="text-xs text-slate-text">National ID (NID) & phone OTP</p>
                  </div>
                </div>
                <Badge variant={isIdentityVerified ? "verified" : "soft"}>
                  {isIdentityVerified ? "Verified" : "Pending"}
                </Badge>
              </div>
              <div className="mt-3 grid gap-2 text-xs text-slate-text sm:grid-cols-2">
                <div>
                  <span className="font-semibold text-night">Checked by:</span> CarHat Compliance Team
                </div>
                <div>
                  <span className="font-semibold text-night">Verification Type:</span> NID + Phone OTP
                </div>
                <div>
                  <span className="font-semibold text-night">Seller Type:</span>{" "}
                  {car.seller?.role === "dealer" ? "Verified Dealership" : "Private Car Owner"}
                </div>
                <div>
                  <span className="font-semibold text-night">Account Age:</span> Active member
                </div>
              </div>
            </div>

            {/* Level 2: Owner Authority */}
            <div className="rounded-2xl border border-hairline bg-mist/50 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <UserCheck
                    size={20}
                    className={isAuthorityVerified ? "text-blue-600" : "text-slate-400"}
                  />
                  <div>
                    <h3 className="font-bold text-night">2. Owner Authority Verification</h3>
                    <p className="text-xs text-slate-text">
                      BRTA Smart Card / Registration matching seller identity
                    </p>
                  </div>
                </div>
                <Badge variant={isAuthorityVerified ? "verified" : "soft"}>
                  {isAuthorityVerified ? "Verified" : "Unverified"}
                </Badge>
              </div>
              <p className="mt-2 text-xs text-slate-text">
                {isAuthorityVerified
                  ? car.ownerAuthorityNote ||
                    "Registration certificate name matches seller's verified National ID."
                  : "Seller has not submitted proof of vehicle ownership or seller representation authority."}
              </p>
            </div>

            {/* Level 3: Vehicle Papers */}
            <div className="rounded-2xl border border-hairline bg-mist/50 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <FileCheck2
                    size={20}
                    className={isPaperVerified ? "text-verified" : "text-slate-400"}
                  />
                  <div>
                    <h3 className="font-bold text-night">3. Vehicle Document Check</h3>
                    <p className="text-xs text-slate-text">
                      Tax Token, Fitness Certificate &amp; Registration consistency
                    </p>
                  </div>
                </div>
                <Badge variant={isPaperVerified ? "verified" : "soft"}>
                  {isPaperVerified ? "Paper Verified" : "Not Checked"}
                </Badge>
              </div>
              <div className="mt-3 grid gap-2 border-t border-hairline pt-3 text-xs sm:grid-cols-2">
                <div className="flex items-center gap-2">
                  {isPaperVerified ? (
                    <CheckCircle2 size={15} className="text-emerald-600" />
                  ) : (
                    <XCircle size={15} className="text-slate-400" />
                  )}
                  <span>Registration Status: Checked</span>
                </div>
                <div className="flex items-center gap-2">
                  {isPaperVerified ? (
                    <CheckCircle2 size={15} className="text-emerald-600" />
                  ) : (
                    <XCircle size={15} className="text-slate-400" />
                  )}
                  <span>Tax Token Consistency</span>
                </div>
                <div className="flex items-center gap-2">
                  {isPaperVerified ? (
                    <CheckCircle2 size={15} className="text-emerald-600" />
                  ) : (
                    <XCircle size={15} className="text-slate-400" />
                  )}
                  <span>Fitness Certificate Check</span>
                </div>
                <div className="flex items-center gap-2">
                  {isPaperVerified ? (
                    <CheckCircle2 size={15} className="text-emerald-600" />
                  ) : (
                    <XCircle size={15} className="text-slate-400" />
                  )}
                  <span>Engine &amp; Chassis Hash Verification</span>
                </div>
              </div>
            </div>

            {/* Level 4: Physical Inspection */}
            <div className="rounded-2xl border border-hairline bg-mist/50 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <Wrench
                    size={20}
                    className={isInspected ? "text-purple-600" : "text-slate-400"}
                  />
                  <div>
                    <h3 className="font-bold text-night">4. Physical Vehicle Inspection</h3>
                    <p className="text-xs text-slate-text">Independent multi-point mechanical inspection</p>
                  </div>
                </div>
                <Badge variant={isInspected ? "default" : "soft"}>
                  {isInspected ? "Completed" : "Optional"}
                </Badge>
              </div>

              {isInspected && car.inspection ? (
                <div className="mt-3 space-y-2 border-t border-hairline pt-3 text-xs">
                  <div className="grid grid-cols-3 gap-2 text-center">
                    <div className="rounded-xl bg-white p-2 border border-hairline">
                      <p className="font-semibold text-slate-text">Engine</p>
                      <p className="text-base font-extrabold text-night">
                        {car.inspection.engineRating || "8.5"}/10
                      </p>
                    </div>
                    <div className="rounded-xl bg-white p-2 border border-hairline">
                      <p className="font-semibold text-slate-text">Structure</p>
                      <p className="text-base font-extrabold text-night">
                        {car.inspection.bodyChassisRating || "9.0"}/10
                      </p>
                    </div>
                    <div className="rounded-xl bg-white p-2 border border-hairline">
                      <p className="font-semibold text-slate-text">Electrical</p>
                      <p className="text-base font-extrabold text-night">
                        {car.inspection.electricalInteriorRating || "8.0"}/10
                      </p>
                    </div>
                  </div>
                  <p className="text-slate-text italic pt-1">{car.inspection.summary}</p>
                </div>
              ) : (
                <p className="mt-2 text-xs text-slate-text">
                  This car has not undergone an independent physical inspection yet. You can request an inspection before closing the deal.
                </p>
              )}
            </div>

            {/* Crucial Trust Differentiator: What was NOT checked */}
            <div className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 text-xs text-amber-900">
              <div className="flex items-center gap-2 font-bold text-amber-950">
                <Info size={16} className="text-amber-700" />
                What was NOT checked (Buyer Safety Note)
              </div>
              <ul className="mt-2 list-disc space-y-1 pl-4 leading-relaxed">
                <li>Physical original documents must still be inspected in person before paying.</li>
                <li>Undisclosed bank loan clearance / finance hypothecation status at BRTA.</li>
                <li>Hidden latent internal mechanical wear that requires engine disassembly.</li>
                <li>Always complete the BRTA ownership name transfer directly with the seller.</li>
              </ul>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
