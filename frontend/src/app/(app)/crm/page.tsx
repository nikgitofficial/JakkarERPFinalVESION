"use client";
import { Plus, Star } from "lucide-react";
import clsx from "clsx";
import { useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Button, ErrorNote, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { peso } from "@/lib/units";

interface Opp { id: string; title: string; customer_name: string | null; email: string | null; phone: string | null; expected_revenue: number; priority: number; stage_id: string; owner_name: string; expected_close: string | null; notes: string | null; status: string }
interface Stage { id: string; name: string; is_won: boolean; items: Opp[] }

function OppModal({ opp, stageId, onClose, onSaved }: { opp?: Opp; stageId?: string; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ title: opp?.title ?? "", customer_name: opp?.customer_name ?? "", email: opp?.email ?? "", phone: opp?.phone ?? "", expected_revenue: String(opp?.expected_revenue ?? ""), priority: opp?.priority ?? 0, expected_close: opp?.expected_close ?? "", notes: opp?.notes ?? "" });
  const [error, setError] = useState<string | null>(null); const [errs, setErrs] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setErrs({});
    try { await api(opp ? `/crm/opportunities/${opp.id}` : "/crm/opportunities", { method: opp ? "PUT" : "POST", body: { ...f, expected_revenue: f.expected_revenue || 0, stage_id: opp ? undefined : stageId } }); onSaved(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); setBusy(false); }
  }
  async function lost() {
    const reason = window.prompt("Why was it lost?"); if (!reason) return;
    try { await api(`/crm/opportunities/${opp!.id}/lost`, { method: "POST", body: { reason } }); onSaved(); } catch (err) { setError((err as ApiError).message); }
  }
  return (
    <Modal title={opp ? "Edit opportunity" : "New opportunity"} onClose={onClose} wide>
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <Field label="Opportunity" error={errs.title}><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="e.g. Monthly order for SM Davao" /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Customer"><Input value={f.customer_name} onChange={(e) => setF({ ...f, customer_name: e.target.value })} /></Field>
          <Field label="Expected revenue (₱)" error={errs.expected_revenue}><Input type="number" min="0" step="any" value={f.expected_revenue} onChange={(e) => setF({ ...f, expected_revenue: e.target.value })} /></Field>
          <Field label="Email" error={errs.email}><Input value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
          <Field label="Phone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label="Expected close" error={errs.expected_close}><Input type="date" value={f.expected_close} onChange={(e) => setF({ ...f, expected_close: e.target.value })} /></Field>
          <Field label="Priority (0–3 stars)"><Input type="number" min="0" max="3" value={f.priority} onChange={(e) => setF({ ...f, priority: Number(e.target.value) })} /></Field>
        </div>
        <Field label="Notes"><Input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></Field>
        <div className="flex justify-between gap-2">
          <div>{opp && <Button type="button" variant="ghost" onClick={lost}>Mark lost</Button>}</div>
          <div className="flex gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
        </div>
      </form>
    </Modal>
  );
}

function Board() {
  const { can } = useAuth();
  const canEdit = can("sales", "management");
  const mine = useSearchParams().get("mine") === "true";
  const { data, loading, error, reload } = useApi<{ stages: Stage[] }>(`/crm/board${mine ? "?mine=true" : ""}`);
  const [modal, setModal] = useState<{ opp?: Opp; stageId?: string } | null>(null);
  const [overStage, setOverStage] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false); const [stageName, setStageName] = useState("");

  async function drop(stageId: string, oppId: string) {
    setOverStage(null); setActionError(null);
    try { await api(`/crm/opportunities/${oppId}/move`, { method: "POST", body: { stage_id: stageId } }); reload(); } catch (e) { setActionError((e as ApiError).message); }
  }
  async function addStage(e: React.FormEvent) {
    e.preventDefault(); setActionError(null);
    try { await api("/crm/stages", { method: "POST", body: { name: stageName } }); setStageName(""); setAdding(false); reload(); } catch (err) { setActionError((err as ApiError).message); }
  }
  return (
    <>
      <PageHeader title={mine ? "My Pipeline" : "Pipeline"} subtitle="Drag a card to the next column as the deal moves along. Dropping it in Won marks it won."
        actions={canEdit && data && <Button onClick={() => setModal({ stageId: data.stages[0]?.id })}><Plus className="h-4 w-4" />New opportunity</Button>} />
      {(error || actionError) && <div className="mb-4"><ErrorNote message={(error || actionError)!} /></div>}
      {loading && !data ? <Skeleton /> : (
        <div className="flex gap-4 overflow-x-auto pb-4">
          {data?.stages.map((s) => (
            <div key={s.id} onDragOver={(e) => { if (canEdit) { e.preventDefault(); setOverStage(s.id); } }} onDragLeave={() => setOverStage(null)}
              onDrop={(e) => { e.preventDefault(); const id = e.dataTransfer.getData("text/plain"); if (id) drop(s.id, id); }}
              className={clsx("w-72 shrink-0 rounded-xl bg-paper p-3", overStage === s.id && "ring-2 ring-teal-400")}>
              <div className="mb-3 flex items-baseline justify-between"><h2 className="font-bold">{s.name}</h2>
                <span className="text-xs text-ink-soft">{s.items.length} · {peso(s.items.reduce((t, o) => t + o.expected_revenue, 0))}</span></div>
              <ul className="space-y-2">{s.items.map((o) => (
                <li key={o.id}><button draggable={canEdit} onDragStart={(e) => e.dataTransfer.setData("text/plain", o.id)} onClick={() => setModal({ opp: o })}
                  className="panel block w-full p-3 text-left hover:border-teal-300">
                  <div className="font-bold">{o.title}</div>
                  {o.customer_name && <div className="text-sm text-ink-soft">{o.customer_name}</div>}
                  <div className="mt-2 flex items-center justify-between text-sm"><span className="font-bold tabular-nums">{peso(o.expected_revenue)}</span>
                    <span className="flex items-center gap-0.5 text-van" aria-label={`Priority ${o.priority}`}>{Array.from({ length: o.priority }, (_, i) => <Star key={i} className="h-3.5 w-3.5 fill-current" />)}</span></div>
                  <div className="mt-1 text-xs text-ink-soft">{o.owner_name}{o.expected_close ? ` · close ${o.expected_close}` : ""}</div>
                </button></li>))}</ul>
              {canEdit && <button onClick={() => setModal({ stageId: s.id })} className="mt-2 w-full rounded-lg py-1.5 text-sm font-bold text-teal-700 hover:bg-white">+ Add</button>}
            </div>))}
          {canEdit && <div className="w-60 shrink-0">{adding ? (
            <form onSubmit={addStage} className="space-y-2"><Input autoFocus aria-label="Stage name" placeholder="Stage name" value={stageName} onChange={(e) => setStageName(e.target.value)} />
              <div className="flex gap-2"><Button type="submit">Add</Button><Button type="button" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button></div></form>
          ) : <button onClick={() => setAdding(true)} className="rounded-lg border border-dashed border-line px-4 py-3 text-sm font-bold text-ink-soft hover:bg-paper">+ Add a column</button>}</div>}
        </div>
      )}
      {modal && <OppModal opp={modal.opp} stageId={modal.stageId} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
    </>
  );
}

export default function CrmPage() { return <Suspense fallback={<Skeleton />}><Board /></Suspense>; }
