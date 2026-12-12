"use client";

import { useCallback, useEffect, useState } from "react";
import { BadgeCheck, Eye, EyeOff, FileImage, History, Lock, Phone, Search, ShieldAlert, StickyNote, Trash2, UserCheck } from "lucide-react";
import { Button, CountTabs, Modal, PageHeader, Pagination, Panel, StatusBadge, api, inputClass } from "@/components/admin/ui";
import { useToast } from "@/components/admin/Toast";
import { cn, timeAgo } from "@/lib/utils";
import { DOCUMENT_TYPE_LABEL, STATUS_LABEL, type DocumentType, type VerificationStatus } from "@/lib/identity/rules";

type Tab = "QUEUE" | "APPROVED" | "REJECTED" | "RESUBMISSION_REQUIRED" | "SUSPENDED" | "EXPIRED" | "all";

interface Row {
  _id: string;
  status: VerificationStatus;
  documentType: DocumentType;
  fullName: string;
  documentNumberMasked: string;
  phone: string;
  phoneVerified: boolean;
  submittedAt: string;
  submissionCount: number;
  decidedAt: string | null;
  expiresAt: string | null;
  reviewer: string | null;
  applicant: { name: string; email: string; avatar?: string; joinedAt: string } | null;
}
interface ListData { items: Row[]; total: number; page: number; pages: number; counts: Record<string, number>; canViewDocuments: boolean }
interface Detail {
  _id: string;
  status: VerificationStatus;
  documentType: DocumentType;
  fullName: string;
  documentNumber: string | null;
  documentNumberMasked: string;
  dateOfBirth: string | null;
  licenceExpiry: string | null;
  phone: string;
  phoneVerified: boolean;
  shareContactWithSellers: boolean;
  consent: { version: string; acceptedAt: string } | null;
  submissionCount: number;
  submittedAt: string;
  reviewer: { name: string } | null;
  decidedAt: string | null;
  decisionReason: string;
  approvedAt: string | null;
  expiresAt: string | null;
  retainDocumentsUntil: string | null;
  notes: { note: string; createdAt: string; author: string }[];
  documents: { id: string; side: string; status: string; bytes: number; createdAt: string; deletedAt: string | null }[];
  applicant: { id: string; name: string; email: string; phone: string; role: string; status: string; city: string; joinedAt: string } | null;
  canViewDocuments: boolean;
  history: { action: string; at: string; actor: string; details: Record<string, unknown> }[];
}

const STATUS_TONE: Record<VerificationStatus, string> = {
  NOT_SUBMITTED: "bg-mist text-slate-text", PENDING: "bg-warning-soft text-warning", UNDER_REVIEW: "bg-haze text-electric-deep",
  APPROVED: "bg-verified-soft text-verified", REJECTED: "bg-danger-soft text-destructive", RESUBMISSION_REQUIRED: "bg-warning-soft text-warning",
  SUSPENDED: "bg-danger-soft text-destructive", EXPIRED: "bg-mist text-slate-text",
};
function VStatus({ s }: { s: VerificationStatus }) {
  return <span className={cn("inline-flex rounded-full px-2.5 py-1 text-xs font-bold", STATUS_TONE[s])}>{STATUS_LABEL[s]}</span>;
}
const fmt = (d?: string | null) => (d ? new Date(d).toLocaleString("en-GB", { dateStyle: "medium", timeStyle: "short" }) : "—");

export default function VerificationsPage() {
  const toast = useToast();
  const [tab, setTab] = useState<Tab>("QUEUE");
  const [q, setQ] = useState("");
  const [query, setQuery] = useState("");
  const [type, setType] = useState("");
  const [page, setPage] = useState(1);
  const [data, setData] = useState<ListData | null>(null);
  const [loading, setLoading] = useState(true);
  const [openId, setOpenId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ status: tab, page: String(page), ...(query ? { q: query } : {}), ...(type ? { type } : {}) });
      setData(await api<ListData>(`/api/admin/verifications?${params}`));
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, [tab, page, query, type, toast]);
  useEffect(() => {
    void load();
  }, [load]);

  const c = data?.counts || {};
  return (
    <div className="space-y-6">
      <PageHeader title="Buyer verification" description="Manual review of NID and driving licence submissions. Separate from car paper checks. Approve only when the photos clearly match the details and the phone is confirmed." />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <CountTabs label="Filter by status" value={tab} onChange={(v) => { setTab(v); setPage(1); }} tabs={[
          { value: "QUEUE", label: "To review", count: (c.PENDING || 0) + (c.UNDER_REVIEW || 0) },
          { value: "APPROVED", label: "Approved", count: c.APPROVED },
          { value: "RESUBMISSION_REQUIRED", label: "Resubmit", count: c.RESUBMISSION_REQUIRED },
          { value: "REJECTED", label: "Rejected", count: c.REJECTED },
          { value: "SUSPENDED", label: "Suspended", count: c.SUSPENDED },
          { value: "EXPIRED", label: "Expired", count: c.EXPIRED },
          { value: "all", label: "All" },
        ]} />
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); setQuery(q.trim()); setPage(1); }}>
          <select aria-label="Document type" className={cn(inputClass, "w-40")} value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
            <option value="">All documents</option>
            <option value="NID">NID</option>
            <option value="DRIVING_LICENCE">Driving licence</option>
          </select>
          <div className="relative">
            <Search size={15} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-text" aria-hidden />
            <input aria-label="Search applicants" className={cn(inputClass, "w-64 pl-9")} placeholder="Name, email, phone or last 4" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
        </form>
      </div>

      <Panel title={tab === "QUEUE" ? "Review queue (oldest first)" : `${tab === "all" ? "All" : STATUS_LABEL[tab as VerificationStatus]} applications`} subtitle={data ? `${data.total} application${data.total === 1 ? "" : "s"}` : undefined} flush>
        {loading && !data ? (
          <div className="space-y-2 p-5">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-14 rounded-xl" />)}</div>
        ) : !data?.items.length ? (
          <p className="px-6 pb-8 pt-4 text-sm text-slate-text">{tab === "QUEUE" ? "The queue is empty. Nice work." : "No applications here."}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="border-y border-hairline bg-mist/60 text-left text-xs font-bold uppercase tracking-wide text-slate-text">
                <tr><th className="px-6 py-3">Applicant</th><th className="px-3 py-3">Document</th><th className="px-3 py-3">Phone</th><th className="px-3 py-3">Submitted</th><th className="px-3 py-3">Status</th><th className="px-6 py-3" /></tr>
              </thead>
              <tbody className="divide-y divide-hairline">
                {data.items.map((r) => (
                  <tr key={r._id} className="hover:bg-mist/40">
                    <td className="px-6 py-3">
                      <p className="font-bold text-night">{r.fullName || r.applicant?.name}</p>
                      <p className="text-xs text-slate-text">{r.applicant?.email} · joined {r.applicant ? timeAgo(r.applicant.joinedAt) : "?"}</p>
                    </td>
                    <td className="px-3 py-3"><p className="font-semibold">{r.documentType === "NID" ? "NID" : "Licence"}</p><p className="text-xs tabular text-slate-text">{r.documentNumberMasked}</p></td>
                    <td className="px-3 py-3 tabular">{r.phone} {r.phoneVerified && <BadgeCheck size={13} className="inline text-verified" aria-label="confirmed" />}</td>
                    <td className="px-3 py-3 text-slate-text">{timeAgo(r.submittedAt)}{r.submissionCount > 1 && <span className="ml-1 text-xs">· attempt {r.submissionCount}</span>}</td>
                    <td className="px-3 py-3"><VStatus s={r.status} />{r.reviewer && r.status === "UNDER_REVIEW" && <p className="mt-1 text-xs text-slate-text">by {r.reviewer}</p>}</td>
                    <td className="px-6 py-3 text-right"><Button size="sm" variant={r.status === "PENDING" ? "primary" : "secondary"} onClick={() => setOpenId(r._id)}>{r.status === "PENDING" ? "Review" : "Open"}</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {data && data.pages > 1 && <div className="px-6 pb-5"><Pagination page={data.page} pages={data.pages} total={data.total} onPage={setPage} noun="applications" /></div>}
      </Panel>

      <p className="flex items-center gap-1.5 text-xs text-slate-text"><Lock size={13} aria-hidden /> Every opened application and document image is recorded in the audit trail with your name.</p>

      {openId && <ReviewModal id={openId} onClose={() => setOpenId(null)} onChanged={load} />}
    </div>
  );
}

function ReviewModal({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged: () => Promise<void> }) {
  const toast = useToast();
  const [d, setD] = useState<Detail | null>(null);
  const [showDocs, setShowDocs] = useState(false);
  const [reason, setReason] = useState("");
  const [note, setNote] = useState("");
  const [phoneConfirmed, setPhoneConfirmed] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const load = useCallback(async () => {
    try {
      setD(await api<Detail>(`/api/admin/verifications/${id}`));
    } catch (e) {
      toast.error((e as Error).message);
      onClose();
    }
  }, [id, toast, onClose]);
  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: string, extra: Record<string, unknown> = {}) => {
    setBusy(action);
    try {
      await api(`/api/admin/verifications/${id}`, { method: "POST", body: JSON.stringify({ action, reason, note: note || undefined, phoneVerified: phoneConfirmed, ...extra }) });
      toast.success(action === "approve" ? "Approved. The buyer can now bid." : "Saved.");
      setReason("");
      setNote("");
      await Promise.all([load(), onChanged()]);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const addNote = async () => {
    if (!note.trim()) return;
    setBusy("note");
    try {
      await api(`/api/admin/verifications/${id}`, { method: "POST", body: JSON.stringify({ note }) });
      setNote("");
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };
  const deleteDocs = async () => {
    setBusy("delete");
    try {
      const res = await api<{ deleted: number }>(`/api/admin/verifications/${id}`, { method: "POST", body: JSON.stringify({ deleteDocuments: true, reason: reason || "Deleted on request" }) });
      toast.success(`Deleted ${res.deleted} image(s).`);
      setConfirmDelete(false);
      setShowDocs(false);
      await load();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const s = d?.status;
  const open = s === "PENDING" || s === "UNDER_REVIEW";
  return (
    <Modal open onClose={onClose} size="xl" title={d ? `${d.fullName} · ${DOCUMENT_TYPE_LABEL[d.documentType]}` : "Loading…"} description={d ? <span className="flex items-center gap-2"><VStatus s={d.status} /> Submitted {fmt(d.submittedAt)} · attempt {d.submissionCount}</span> : undefined}
      footer={d && (
        <>
          {s === "PENDING" && <Button onClick={() => act("start_review")} loading={busy === "start_review"}>Start review</Button>}
          {s === "UNDER_REVIEW" && <Button variant="ghost" onClick={() => act("return_to_queue")} loading={busy === "return_to_queue"}>Return to queue</Button>}
          {open && <Button onClick={() => act("request_resubmission")} loading={busy === "request_resubmission"} disabled={reason.trim().length < 5}>Ask for new photos</Button>}
          {open && <Button variant="danger" onClick={() => act("reject")} loading={busy === "reject"} disabled={reason.trim().length < 5}>Reject</Button>}
          {open && <Button variant="success" onClick={() => act("approve")} loading={busy === "approve"} disabled={!phoneConfirmed || !d.canViewDocuments}>Approve</Button>}
          {s === "APPROVED" && <Button variant="danger" onClick={() => act("suspend")} loading={busy === "suspend"} disabled={reason.trim().length < 5}>Suspend bidding</Button>}
          {s === "SUSPENDED" && <Button variant="success" onClick={() => act("reinstate")} loading={busy === "reinstate"}>Reinstate</Button>}
        </>
      )}>
      {!d ? <div className="skeleton h-80 rounded-2xl" /> : (
        <div className="grid gap-6 lg:grid-cols-[1.2fr_1fr]">
          <div className="space-y-5">
            <section>
              <div className="flex items-center justify-between">
                <h3 className="flex items-center gap-2 text-sm font-extrabold text-night"><FileImage size={15} aria-hidden /> Document images</h3>
                {d.canViewDocuments && d.documents.some((x) => x.status !== "DELETED") && (
                  <Button size="sm" variant="ghost" onClick={() => setShowDocs((x) => !x)}>{showDocs ? <><EyeOff size={14} aria-hidden /> Hide</> : <><Eye size={14} aria-hidden /> Show images</>}</Button>
                )}
              </div>
              {!d.canViewDocuments ? (
                <p className="mt-2 rounded-xl bg-mist px-4 py-3 text-sm text-slate-text">Your role can&apos;t open identity documents. Ask an admin for the &quot;Open buyer NID / driving licence images&quot; permission.</p>
              ) : d.documents.every((x) => x.status === "DELETED") ? (
                <p className="mt-2 rounded-xl bg-mist px-4 py-3 text-sm text-slate-text">The images have been deleted.</p>
              ) : showDocs ? (
                <div className="mt-3 grid gap-3 sm:grid-cols-2">
                  {d.documents.filter((x) => x.status !== "DELETED").map((doc) => (
                    <figure key={doc.id} className="overflow-hidden rounded-xl border border-hairline bg-mist">
                      {/* eslint-disable-next-line @next/next/no-img-element -- streamed through the audited, authenticated proxy */}
                      <img src={`/api/admin/verifications/documents/${doc.id}`} alt={`${doc.side.toLowerCase()} of document`} className="max-h-80 w-full object-contain" referrerPolicy="no-referrer" />
                      <figcaption className="px-3 py-2 text-xs font-semibold text-slate-text">{doc.side === "SELFIE" ? "Selfie with document" : doc.side === "FRONT" ? "Front" : "Back"}</figcaption>
                    </figure>
                  ))}
                </div>
              ) : (
                <p className="mt-2 rounded-xl bg-mist px-4 py-3 text-sm text-slate-text">Images are hidden until you choose to show them. Opening them is logged.</p>
              )}
            </section>

            <section className="grid gap-3 rounded-2xl border border-hairline p-4 text-sm sm:grid-cols-2">
              <Info label="Name on document" value={d.fullName} />
              <Info label={d.documentType === "NID" ? "NID number" : "Licence number"} value={d.documentNumber ?? d.documentNumberMasked} mono />
              <Info label="Date of birth" value={d.dateOfBirth ?? "Hidden"} />
              {d.documentType === "DRIVING_LICENCE" && <Info label="Licence expiry" value={d.licenceExpiry ? new Date(d.licenceExpiry).toLocaleDateString("en-GB") : "—"} />}
              <Info label="Phone" value={<a href={`tel:${d.phone}`} className="inline-flex items-center gap-1 text-electric hover:underline"><Phone size={13} aria-hidden /> {d.phone}</a>} />
              <Info label="Shares phone with sellers" value={d.shareContactWithSellers ? "Yes, per bid" : "No"} />
              <Info label="Consent" value={d.consent ? `v${d.consent.version} · ${fmt(d.consent.acceptedAt)}` : "—"} />
              {d.approvedAt && <Info label="Approved / expires" value={`${fmt(d.approvedAt)} → ${fmt(d.expiresAt)}`} />}
              {d.retainDocumentsUntil && <Info label="Images kept until" value={fmt(d.retainDocumentsUntil)} />}
              {d.decisionReason && <Info label="Reason given to buyer" value={d.decisionReason} />}
            </section>

            {open && (
              <section className="space-y-3 rounded-2xl border border-electric/20 bg-haze p-4">
                <h3 className="text-sm font-extrabold text-night">Decision</h3>
                <label className="flex items-start gap-2.5 text-sm text-night">
                  <input type="checkbox" checked={phoneConfirmed} onChange={(e) => setPhoneConfirmed(e.target.checked)} className="mt-0.5 size-4" />
                  I called or messaged {d.phone} and confirmed it belongs to the applicant.
                </label>
                <textarea aria-label="Reason shown to the applicant" rows={2} maxLength={500} className={cn(inputClass, "h-auto py-2.5")} value={reason} onChange={(e) => setReason(e.target.value)}
                  placeholder="Reason shown to the applicant (needed to reject or ask for new photos), e.g. The back photo is blurry." />
                <p className="text-xs text-slate-text">Approving needs the phone confirmation. Rejecting or asking for new photos needs a reason.</p>
              </section>
            )}
            {(s === "APPROVED") && (
              <textarea aria-label="Reason for suspension" rows={2} maxLength={500} className={cn(inputClass, "h-auto py-2.5")} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason for suspending (shown to the buyer)" />
            )}
          </div>

          <div className="space-y-5">
            {d.applicant && (
              <section className="rounded-2xl border border-hairline p-4 text-sm">
                <h3 className="flex items-center gap-2 font-extrabold text-night"><UserCheck size={15} aria-hidden /> Account</h3>
                <p className="mt-2 font-semibold">{d.applicant.name}</p>
                <p className="text-slate-text">{d.applicant.email}</p>
                <p className="text-slate-text">Account phone: {d.applicant.phone || "—"} {d.applicant.phone && d.applicant.phone !== d.phone && <span className="text-warning">(differs)</span>}</p>
                <p className="text-slate-text">Joined {fmt(d.applicant.joinedAt)} · {d.applicant.city || "no city"}</p>
                <div className="mt-2 flex gap-2"><StatusBadge status={d.applicant.status || "active"} /></div>
              </section>
            )}

            <section className="rounded-2xl border border-hairline p-4">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-night"><StickyNote size={15} aria-hidden /> Internal notes</h3>
              <ul className="mt-2 space-y-2 text-sm">
                {d.notes.length === 0 && <li className="text-slate-text">No notes yet.</li>}
                {d.notes.map((n, i) => <li key={i} className="rounded-xl bg-mist px-3 py-2"><p>{n.note}</p><p className="mt-0.5 text-xs text-slate-text">{n.author} · {timeAgo(n.createdAt)}</p></li>)}
              </ul>
              <div className="mt-2 flex gap-2">
                <input aria-label="New internal note" className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Only staff see this" maxLength={1000} />
                <Button size="sm" onClick={addNote} loading={busy === "note"} disabled={!note.trim()}>Add</Button>
              </div>
            </section>

            <section className="rounded-2xl border border-hairline p-4">
              <h3 className="flex items-center gap-2 text-sm font-extrabold text-night"><History size={15} aria-hidden /> History</h3>
              <ol className="mt-2 max-h-64 space-y-2 overflow-y-auto text-sm">
                {d.history.map((h, i) => (
                  <li key={i} className="flex justify-between gap-3">
                    <span><span className="font-semibold">{h.action.replace("verification.", "").replace(/_/g, " ")}</span> <span className="text-slate-text">· {h.actor}</span></span>
                    <time className="shrink-0 text-xs text-slate-text" dateTime={h.at}>{timeAgo(h.at)}</time>
                  </li>
                ))}
              </ol>
            </section>

            {d.canViewDocuments && !open && d.documents.some((x) => x.status !== "DELETED") && (
              <section className="rounded-2xl border border-destructive/20 p-4 text-sm">
                <h3 className="flex items-center gap-2 font-extrabold text-destructive"><ShieldAlert size={15} aria-hidden /> Delete images now</h3>
                <p className="mt-1 text-slate-text">For deletion requests. The decision and audit trail stay; the photos are destroyed in storage.</p>
                {confirmDelete ? (
                  <div className="mt-2 flex gap-2"><Button size="sm" variant="danger" onClick={deleteDocs} loading={busy === "delete"}>Yes, delete permanently</Button><Button size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>Cancel</Button></div>
                ) : <Button size="sm" variant="ghost" className="mt-2" onClick={() => setConfirmDelete(true)}><Trash2 size={14} aria-hidden /> Delete images</Button>}
              </section>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}

function Info({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div>
      <p className="text-xs font-semibold text-slate-text">{label}</p>
      <p className={cn("mt-0.5 font-semibold text-night", mono && "tabular tracking-wide")}>{value}</p>
    </div>
  );
}
