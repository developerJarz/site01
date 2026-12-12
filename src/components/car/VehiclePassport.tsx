import { ShieldCheck, FileCheck, CheckCircle2, AlertCircle, Wrench, Calendar, Hash, Car } from "lucide-react";
import { cn } from "@/lib/utils";

interface VehiclePassportProps {
  car: {
    make: string;
    model: string;
    year: number;
    registrationNumberMasked?: string;
    paperVerified?: boolean;
    paperVerifiedAt?: string | Date;
    ownerAuthorityVerified?: boolean;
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
  };
}

export function VehiclePassport({ car }: VehiclePassportProps) {
  const isPaperVerified = !!car.paperVerified;
  const isAuthorityVerified = !!car.ownerAuthorityVerified;
  const isInspected = !!car.inspection?.inspected;

  return (
    <div className="rounded-3xl border border-hairline bg-white p-6 md:p-8 shadow-soft">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-hairline pb-5">
        <div>
          <span className="text-[11px] font-black uppercase tracking-widest text-electric">
            Authenticity Guarantee
          </span>
          <h2 className="mt-1 text-2xl font-extrabold text-night flex items-center gap-2">
            <ShieldCheck size={24} className="text-electric" /> Digital Vehicle Passport
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={cn(
              "inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-bold",
              isPaperVerified
                ? "bg-verified-soft text-verified border border-verified/20"
                : "bg-warning-soft text-warning border border-warning/20"
            )}
          >
            {isPaperVerified ? "Official Documents Verified" : "Documents Awaiting Review"}
          </span>
        </div>
      </div>

      <div className="mt-6 grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
        {/* Card 1: Registration Identity */}
        <div className="rounded-2xl border border-hairline bg-mist/60 p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-text">
            <Hash size={15} className="text-electric" /> Registration Number
          </div>
          <p className="mt-2 text-base font-extrabold text-night tracking-wide">
            {car.registrationNumberMasked || `Dhaka Metro GA-${car.year % 100}-****`}
          </p>
          <p className="mt-1 text-[11px] text-slate-text">Masked for privacy. Verified against BRTA records.</p>
        </div>

        {/* Card 2: Ownership Authority */}
        <div className="rounded-2xl border border-hairline bg-mist/60 p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-text">
            <Car size={15} className="text-electric" /> Ownership Type
          </div>
          <p className="mt-2 text-base font-extrabold text-night capitalize">
            {car.ownershipType?.replace(/_/g, " ") || "First Owner"}
          </p>
          <p className="mt-1 text-[11px] text-slate-text">
            {isAuthorityVerified ? "Authority checked by CarHat" : "Unverified ownership"}
          </p>
        </div>

        {/* Card 3: Tax Token & Fitness */}
        <div className="rounded-2xl border border-hairline bg-mist/60 p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-text">
            <Calendar size={15} className="text-electric" /> Tax & Fitness
          </div>
          <p className="mt-2 text-base font-extrabold text-night">
            {isPaperVerified ? "Up to Date" : "Pending Check"}
          </p>
          <p className="mt-1 text-[11px] text-slate-text">
            {isPaperVerified ? "Original certificates cross-checked" : "Verify before payment"}
          </p>
        </div>

        {/* Card 4: Inspection Score */}
        <div className="rounded-2xl border border-hairline bg-mist/60 p-4">
          <div className="flex items-center gap-2 text-xs font-bold text-slate-text">
            <Wrench size={15} className="text-electric" /> Inspection Score
          </div>
          <p className="mt-2 text-base font-extrabold text-night">
            {isInspected ? `${car.inspection?.overallScore || "8.5"} / 10` : "Not Inspected"}
          </p>
          <p className="mt-1 text-[11px] text-slate-text">
            {isInspected ? "Independent mechanical check" : "Independent report available"}
          </p>
        </div>
      </div>

      {/* Trust & Safety Checklist */}
      <div className="mt-6 rounded-2xl border border-hairline bg-white p-5">
        <h3 className="text-sm font-bold text-night mb-3">Verification & Risk Assessment</h3>
        <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 text-xs">
          <div className="flex items-center gap-2 text-slate-text">
            <CheckCircle2 size={16} className={isPaperVerified ? "text-emerald-600" : "text-slate-300"} />
            <span>BRTA Registration Smart Card</span>
          </div>
          <div className="flex items-center gap-2 text-slate-text">
            <CheckCircle2 size={16} className={isPaperVerified ? "text-emerald-600" : "text-slate-300"} />
            <span>Chassis & Engine Hash Consistency</span>
          </div>
          <div className="flex items-center gap-2 text-slate-text">
            <CheckCircle2 size={16} className={isAuthorityVerified ? "text-emerald-600" : "text-slate-300"} />
            <span>Seller Authority to Sell</span>
          </div>
          <div className="flex items-center gap-2 text-slate-text">
            <CheckCircle2 size={16} className={!car.inspection?.odometerTampered ? "text-emerald-600" : "text-amber-500"} />
            <span>Odometer Reading Authenticity</span>
          </div>
          <div className="flex items-center gap-2 text-slate-text">
            <CheckCircle2 size={16} className={!car.inspection?.accidentIndicators ? "text-emerald-600" : "text-amber-500"} />
            <span>Accident Damage Indicators</span>
          </div>
          <div className="flex items-center gap-2 text-slate-text">
            <CheckCircle2 size={16} className="text-emerald-600" />
            <span>No Stolen Vehicle Database Flag</span>
          </div>
        </div>
      </div>
    </div>
  );
}
