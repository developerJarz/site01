"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, BadgeCheck, Camera, CheckCircle2, Clock, FileImage, Loader2, Lock, RotateCcw, ShieldAlert, ShieldCheck, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Alert } from "@/components/ui/page";
import { cn } from "@/lib/utils";
import { CONSENT_TEXT, CONSENT_VERSION, DOCUMENT_TYPE_LABEL, MAX_DOCUMENT_BYTES, DOCUMENT_MIME_TYPES, type DocumentSide, type DocumentType, type VerificationStatus } from "@/lib/identity/rules";
import { request } from "@/components/auction/shared";

interface Own {
  status: VerificationStatus;
  statusLabel: string;
  canSubmit: boolean;
  canBid: boolean;
  documentType: DocumentType | null;
  documentNumberMasked: string | null;
  fullName: string;
  phone: string;
  phoneVerified: boolean;
  shareContactWithSellers: boolean;
  decisionReason: string;
  submittedAt: string | null;
  approvedAt: string | null;
  expiresAt: string | null;
  submissionCount: number;
}

const fmtDate = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" }) : "");

export function VerificationCenter() {
  const [own, setOwn] = useState<Own | null>(null);
  const [error, setError] = useState("");
  const [editing, setEditing] = useState(false);

  const load = useCallback(async () => {
    try {
      const data = await request<{ verification: Own }>("/api/verification", { cache: "no-store" });
      setOwn(data.verification);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Couldn't load your verification.");
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  if (error && !own) return <Alert className="mt-8">{error}</Alert>;
  if (!own) return <div className="skeleton mt-8 h-64 rounded-3xl" />;

  const showForm = own.canSubmit && (own.status === "NOT_SUBMITTED" || editing);
  return (
    <div className="mt-8 space-y-6">
      <StatusCard own={own} onResubmit={() => setEditing(true)} showingForm={showForm} />
      {showForm && <SubmissionForm own={own} onSubmitted={async () => { setEditing(false); await load(); }} />}
      <PrivacyCard />
    </div>
  );
}

function StatusCard({ own, onResubmit, showingForm }: { own: Own; onResubmit: () => void; showingForm: boolean }) {
  const tone =
    own.status === "APPROVED" ? "good" : ["PENDING", "UNDER_REVIEW"].includes(own.status) ? "info" : own.status === "NOT_SUBMITTED" ? "neutral" : "bad";
  const Icon = own.status === "APPROVED" ? BadgeCheck : ["PENDING", "UNDER_REVIEW"].includes(own.status) ? Clock : own.status === "NOT_SUBMITTED" ? ShieldCheck : ShieldAlert;
  return (
    <section aria-live="polite" className={cn("rounded-3xl border p-6",
      tone === "good" && "border-verified/25 bg-verified-soft", tone === "info" && "border-electric/20 bg-haze",
      tone === "bad" && "border-warning/25 bg-warning-soft", tone === "neutral" && "border-hairline bg-white shadow-soft")}>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex gap-3.5">
          <span className={cn("flex size-12 shrink-0 items-center justify-center rounded-2xl bg-white", tone === "good" ? "text-verified" : tone === "bad" ? "text-warning" : "text-electric")}>
            <Icon size={24} aria-hidden />
          </span>
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-slate-text">Status</p>
            <h2 className="text-xl font-extrabold text-night">{own.statusLabel}</h2>
            <p className="mt-1 text-sm text-slate-text">
              {own.status === "NOT_SUBMITTED" && "Upload your NID or driving licence to start bidding on verified-only cars."}
              {own.status === "PENDING" && `Submitted ${fmtDate(own.submittedAt)}. It's in the queue for our team.`}
              {own.status === "UNDER_REVIEW" && "A CarHat team member is checking your documents now. We may call you to confirm your phone number."}
              {own.status === "APPROVED" && `Verified on ${fmtDate(own.approvedAt)}. Valid until ${fmtDate(own.expiresAt)}.`}
              {own.status === "EXPIRED" && "Your verification has expired. Submit your document again to keep bidding."}
              {own.status === "SUSPENDED" && "Bidding is turned off for your account. Contact support if you think this is a mistake."}
              {(own.status === "REJECTED" || own.status === "RESUBMISSION_REQUIRED") && "Fix the issue below and send new photos."}
            </p>
            {own.decisionReason && (
              <p className="mt-3 rounded-xl bg-white px-3.5 py-2.5 text-sm text-night"><span className="font-bold">Reason from our team: </span>{own.decisionReason}</p>
            )}
          </div>
        </div>
        {own.canSubmit && own.status !== "NOT_SUBMITTED" && !showingForm && (
          <Button onClick={onResubmit}><RotateCcw size={16} aria-hidden /> Submit again</Button>
        )}
        {own.status === "APPROVED" && <Button asChild variant="secondary"><Link href="/auctions">Browse auctions</Link></Button>}
      </div>
      {own.documentType && (
        <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-2xl bg-white/80 px-4 py-3"><dt className="text-xs font-semibold text-slate-text">Document</dt><dd className="font-bold text-night">{DOCUMENT_TYPE_LABEL[own.documentType]}</dd></div>
          <div className="rounded-2xl bg-white/80 px-4 py-3"><dt className="text-xs font-semibold text-slate-text">Number</dt><dd className="font-bold tabular text-night">{own.documentNumberMasked}</dd></div>
          <div className="rounded-2xl bg-white/80 px-4 py-3"><dt className="text-xs font-semibold text-slate-text">Phone</dt><dd className="font-bold tabular text-night">{own.phone} {own.phoneVerified && <CheckCircle2 size={14} className="inline text-verified" aria-label="confirmed" />}</dd></div>
        </dl>
      )}
    </section>
  );
}

type Uploaded = { id: string; preview: string; name: string };

function SubmissionForm({ own, onSubmitted }: { own: Own; onSubmitted: () => Promise<void> }) {
  const [documentType, setDocumentType] = useState<DocumentType>(own.documentType || "NID");
  const [fullName, setFullName] = useState(own.fullName || "");
  const [documentNumber, setDocumentNumber] = useState("");
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [licenceExpiry, setLicenceExpiry] = useState("");
  const [phone, setPhone] = useState(own.phone || "");
  const [share, setShare] = useState(own.shareContactWithSellers);
  const [consent, setConsent] = useState(false);
  const [files, setFiles] = useState<Partial<Record<DocumentSide, Uploaded>>>({});
  const [uploading, setUploading] = useState<DocumentSide | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const upload = async (side: DocumentSide, file: File) => {
    setError("");
    if (!DOCUMENT_MIME_TYPES.includes(file.type)) return setError("Use a JPG, PNG or WebP photo.");
    if (file.size > MAX_DOCUMENT_BYTES) return setError("Each photo must be smaller than 8 MB.");
    setUploading(side);
    try {
      const form = new FormData();
      form.set("side", side);
      form.set("file", file);
      const res = await fetch("/api/verification/documents", { method: "POST", body: form });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Upload failed.");
      setFiles((f) => {
        if (f[side]) URL.revokeObjectURL(f[side]!.preview);
        return { ...f, [side]: { id: data.id, preview: URL.createObjectURL(file), name: file.name } };
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed.");
    } finally {
      setUploading(null);
    }
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!files.FRONT || !files.BACK) return setError("Upload photos of the front and back of your document.");
    if (!consent) return setError("Read and accept the consent statement to continue.");
    setBusy(true);
    try {
      await request("/api/verification", {
        method: "POST",
        json: {
          documentType, fullName, documentNumber, dateOfBirth, licenceExpiry: documentType === "DRIVING_LICENCE" ? licenceExpiry : undefined, phone,
          shareContactWithSellers: share, consent: true, consentVersion: CONSENT_VERSION,
          documentIds: { FRONT: files.FRONT.id, BACK: files.BACK.id, SELFIE: files.SELFIE?.id },
        },
      });
      await onSubmitted();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't submit your documents.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <form onSubmit={submit} className="space-y-6 rounded-3xl border border-hairline bg-white p-6 shadow-soft md:p-8" noValidate>
      <fieldset>
        <legend className="text-base font-extrabold text-night">1. Choose your document</legend>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          {(["NID", "DRIVING_LICENCE"] as const).map((t) => (
            <label key={t} className={cn("flex cursor-pointer items-center gap-3 rounded-2xl border p-4 text-sm font-semibold transition", documentType === t ? "border-electric bg-haze text-electric-deep" : "border-hairline hover:border-electric/40")}>
              <input type="radio" name="documentType" value={t} checked={documentType === t} onChange={() => setDocumentType(t)} className="size-4 accent-[var(--color-electric)]" />
              {DOCUMENT_TYPE_LABEL[t]}
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2">
        <legend className="mb-3 text-base font-extrabold text-night">2. Your details, exactly as on the document</legend>
        <Field id="v-name" label="Full name">
          <input id="v-name" className="field h-11 w-full" autoComplete="name" value={fullName} onChange={(e) => setFullName(e.target.value)} required maxLength={100} />
        </Field>
        <Field id="v-number" label={documentType === "NID" ? "NID number" : "Licence number"} hint={documentType === "NID" ? "10 digits (smart card) or 13 / 17 digits" : "Letters and digits, as printed"}>
          <input id="v-number" className="field h-11 w-full tabular" autoComplete="off" inputMode={documentType === "NID" ? "numeric" : "text"} value={documentNumber} onChange={(e) => setDocumentNumber(e.target.value)} required maxLength={24} />
        </Field>
        <Field id="v-dob" label="Date of birth">
          <input id="v-dob" type="date" className="field h-11 w-full" value={dateOfBirth} onChange={(e) => setDateOfBirth(e.target.value)} required max={new Date().toISOString().slice(0, 10)} />
        </Field>
        {documentType === "DRIVING_LICENCE" && (
          <Field id="v-exp" label="Licence expiry date">
            <input id="v-exp" type="date" className="field h-11 w-full" value={licenceExpiry} onChange={(e) => setLicenceExpiry(e.target.value)} required />
          </Field>
        )}
        <Field id="v-phone" label="Mobile number" hint="Our team may call this number to confirm it's yours.">
          <input id="v-phone" type="tel" className="field h-11 w-full tabular" autoComplete="tel" placeholder="01XXXXXXXXX" value={phone} onChange={(e) => setPhone(e.target.value)} required />
        </Field>
      </fieldset>

      <fieldset>
        <legend className="text-base font-extrabold text-night">3. Photos</legend>
        <p className="mt-1 text-sm text-slate-text">Clear, in focus, all four corners visible, no glare. JPG, PNG or WebP up to 8 MB.</p>
        <div className="mt-3 grid gap-3 sm:grid-cols-3">
          <PhotoSlot side="FRONT" label="Front" required file={files.FRONT} busy={uploading === "FRONT"} onPick={upload} onClear={() => setFiles((f) => ({ ...f, FRONT: undefined }))} />
          <PhotoSlot side="BACK" label="Back" required file={files.BACK} busy={uploading === "BACK"} onPick={upload} onClear={() => setFiles((f) => ({ ...f, BACK: undefined }))} />
          <PhotoSlot side="SELFIE" label="Selfie holding it (optional)" file={files.SELFIE} busy={uploading === "SELFIE"} onPick={upload} onClear={() => setFiles((f) => ({ ...f, SELFIE: undefined }))} />
        </div>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="text-base font-extrabold text-night">4. Consent</legend>
        <ul className="space-y-1.5 rounded-2xl bg-mist p-4 text-sm text-slate-text">
          {CONSENT_TEXT.map((t) => <li key={t} className="flex gap-2"><CheckCircle2 size={15} className="mt-0.5 shrink-0 text-electric" aria-hidden />{t}</li>)}
        </ul>
        <label className="flex items-start gap-2.5 text-sm font-semibold text-night">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-electric)]" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          I have read and agree to the statements above.
        </label>
        <label className="flex items-start gap-2.5 text-sm text-slate-text">
          <input type="checkbox" className="mt-0.5 size-4 accent-[var(--color-electric)]" checked={share} onChange={(e) => setShare(e.target.checked)} />
          Optional: when I bid and tick &quot;share my number&quot;, sellers may see this phone number. Your document is never shared.
        </label>
      </fieldset>

      {error && <Alert>{error}</Alert>}
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-hairline pt-5">
        <p className="flex items-center gap-1.5 text-xs text-slate-text"><Lock size={13} aria-hidden /> Encrypted and stored privately. Only authorised CarHat staff can open it.</p>
        <Button type="submit" size="lg" disabled={busy || !!uploading}>{busy ? <><Loader2 size={16} className="animate-spin" aria-hidden /> Submitting…</> : "Submit for review"}</Button>
      </div>
    </form>
  );
}

function Field({ id, label, hint, children }: { id: string; label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label htmlFor={id} className="text-sm font-semibold text-night">{label}</label>
      <div className="mt-1.5">{children}</div>
      {hint && <p className="mt-1 text-xs text-slate-text">{hint}</p>}
    </div>
  );
}

function PhotoSlot({ side, label, required, file, busy, onPick, onClear }: { side: DocumentSide; label: string; required?: boolean; file?: Uploaded; busy: boolean; onPick: (side: DocumentSide, f: File) => void; onClear: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="relative">
      <input ref={input} type="file" accept={DOCUMENT_MIME_TYPES.join(",")} className="sr-only" id={`slot-${side}`}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onPick(side, f); e.target.value = ""; }} />
      {file ? (
        <div className="overflow-hidden rounded-2xl border border-verified/30">
          {/* eslint-disable-next-line @next/next/no-img-element -- local preview of the user's own file */}
          <img src={file.preview} alt={`${label} preview`} className="aspect-[4/3] w-full object-cover" />
          <div className="flex items-center justify-between gap-2 bg-verified-soft px-3 py-2 text-xs font-semibold text-verified">
            <span className="flex items-center gap-1"><CheckCircle2 size={13} aria-hidden /> {label}</span>
            <button type="button" onClick={onClear} className="rounded-full p-1 hover:bg-white" aria-label={`Remove ${label} photo`}><X size={14} /></button>
          </div>
        </div>
      ) : (
        <label htmlFor={`slot-${side}`} className="flex aspect-[4/3] cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-hairline bg-mist/50 p-3 text-center text-sm font-semibold text-slate-text transition hover:border-electric hover:text-electric">
          {busy ? <Loader2 size={22} className="animate-spin" aria-hidden /> : side === "SELFIE" ? <Camera size={22} aria-hidden /> : <FileImage size={22} aria-hidden />}
          <span>{busy ? "Uploading…" : label}{required && !busy ? " *" : ""}</span>
          {!busy && <span className="inline-flex items-center gap-1 text-xs font-medium"><Upload size={12} aria-hidden /> Choose photo</span>}
        </label>
      )}
    </div>
  );
}

function PrivacyCard() {
  return (
    <section className="rounded-3xl border border-hairline bg-white p-6 text-sm text-slate-text shadow-soft">
      <h2 className="flex items-center gap-2 text-base font-extrabold text-night"><Lock size={16} className="text-electric" aria-hidden /> How we protect your document</h2>
      <ul className="mt-3 space-y-2">
        <li>• Photos go to private storage with no public link. Staff view them through a secure page, and every view is logged.</li>
        <li>• Your document number is encrypted. Sellers and other buyers never see it; staff lists show only the last four digits.</li>
        <li>• This is a manual check by CarHat staff. We don&apos;t check your document against any government database.</li>
        <li>• Photos from rejected or replaced applications are deleted after 90 days at most, and from approved ones 6 months after approval expires.</li>
        <li className="flex items-start gap-1.5"><AlertCircle size={14} className="mt-0.5 shrink-0" aria-hidden /> To have your documents deleted sooner, message us from the <Link href="/contact" className="font-semibold text-electric hover:underline">contact page</Link>.</li>
      </ul>
    </section>
  );
}
