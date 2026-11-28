"use client";
import { Plus } from "lucide-react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useCompany } from "@/lib/company";
import { printSheet } from "@/lib/print";
import { peso } from "@/lib/units";

type Source = "banks" | "department" | "warehouse" | "suppliers" | "customers";
interface DField { key: string; label: string; type?: "text" | "number" | "date" | "select"; options?: string[]; max?: number; required?: boolean; source?: Source }
type LineTotal = { sum: string } | { product: [string, string] } | null;
type Row = Record<string, string | number | null>;
interface Doc {
  id: string; doc_no: string; doc_date: string; status: "DRAFT" | "APPROVED" | "POSTED" | "CANCELLED"; party: string | null; amount: number; remarks: string | null;
  details: Row; lines: Row[]; cancel_reason: string | null; created_by_name: string; approved_by_name: string | null;
  source_no: string | null; children: { type: string; doc_no: string }[];
}
interface Cfg {
  type: string; label: string; blurb: string; party: { label: string; source?: Source } | null; convertTo: { type: string; label: string }[]; fields: DField[]; lines: DField[] | null; lineTotal: LineTotal;
  amount: "manual" | "lines" | "none"; balanced: [string, string] | null; canWrite: boolean; canApprove: boolean; canPost: boolean; items: Doc[];
}

const tone = { DRAFT: "neutral", APPROVED: "info", POSTED: "good", CANCELLED: "bad" } as const;
const label = { DRAFT: "Draft", APPROVED: "Approved", POSTED: "Posted", CANCELLED: "Cancelled" } as const;
const statuses = ["", "DRAFT", "APPROVED", "POSTED", "CANCELLED"] as const;

function lineTotal(lt: LineTotal, lines: Row[]) {
  if (!lt) return 0;
  return lines.reduce((s, l) => s + ("sum" in lt ? Number(l[lt.sum] || 0) : Number(l[lt.product[0]] || 0) * Number(l[lt.product[1]] || 0)), 0);
}
const show = (v: string | number | null | undefined, f: DField) => v == null || v === "" ? "—" : f.type === "number" ? Number(v).toLocaleString("en-PH") : String(v);

const lookupPath: Record<Source, string> = { banks: "/setup/banks", department: "/setup/department", warehouse: "/locations", suppliers: "/suppliers", customers: "/customers" };
/** Names to suggest for a field. People can still type anything else, so a missing list never blocks them. */
function useOptions(source?: Source) {
  const { data } = useApi<{ items: { name: string; type?: string; is_active?: boolean }[] }>(source ? lookupPath[source] : null);
  return (data?.items ?? []).filter((i) => i.is_active !== false && (source !== "warehouse" || i.type === "WAREHOUSE")).map((i) => i.name);
}

function Control({ f, value, onChange, small }: { f: DField; value: string; onChange: (v: string) => void; small?: boolean }) {
  const cls = small ? "py-1.5" : "";
  const options = useOptions(f.source);
  if (f.source) return (<><Input className={cls} list={`opt-${f.key}`} value={value} onChange={(e) => onChange(e.target.value)} aria-label={small ? f.label : undefined} />
    <datalist id={`opt-${f.key}`}>{options.map((o) => <option key={o} value={o} />)}</datalist></>);
  if (f.type === "select") return <Select className={cls} value={value} onChange={(e) => onChange(e.target.value)}><option value="">Choose…</option>{f.options!.map((o) => <option key={o}>{o}</option>)}</Select>;
  return <Input className={cls} type={f.type === "number" ? "number" : f.type === "date" ? "date" : "text"} step="any" min={f.type === "number" ? 0 : undefined}
    value={value} onChange={(e) => onChange(e.target.value)} aria-label={small ? f.label : undefined} />;
}

function DocForm({ cfg, doc, onClose, onDone }: { cfg: Cfg; doc?: Doc; onClose: () => void; onDone: () => void }) {
  const str = (v: unknown) => (v == null ? "" : String(v));
  const [date, setDate] = useState(doc?.doc_date ?? new Date().toISOString().slice(0, 10));
  const [party, setParty] = useState(doc?.party ?? "");
  const [remarks, setRemarks] = useState(doc?.remarks ?? "");
  const [amount, setAmount] = useState(doc && cfg.amount === "manual" ? String(doc.amount) : "");
  const [details, setDetails] = useState<Record<string, string>>(Object.fromEntries(cfg.fields.map((f) => [f.key, str(doc?.details?.[f.key])])));
  const blank = () => Object.fromEntries((cfg.lines ?? []).map((f) => [f.key, ""])) as Record<string, string>;
  const [lines, setLines] = useState<Record<string, string>[]>(doc?.lines?.length ? doc.lines.map((l) => Object.fromEntries((cfg.lines ?? []).map((f) => [f.key, str(l[f.key])]))) : cfg.lines ? [blank()] : []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errs, setErrs] = useState<Record<string, string>>({});
  const total = cfg.amount === "lines" ? lineTotal(cfg.lineTotal, lines) : 0;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null); setErrs({});
    const body = { doc_date: date, party, remarks, details, ...(cfg.lines ? { lines } : {}), ...(cfg.amount === "manual" ? { amount } : {}) };
    try {
      await api(doc ? `/documents/${cfg.type}/${doc.id}` : `/documents/${cfg.type}`, { method: doc ? "PATCH" : "POST", body });
      onDone();
    } catch (err) {
      const x = err as ApiError;
      setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); setBusy(false);
    }
  }

  return (
    <Modal title={`${doc ? "Edit" : "New"} ${cfg.label.toLowerCase()}`} onClose={onClose} wide>
      <form onSubmit={submit} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Date" error={errs.doc_date}><Input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
          {cfg.party && <Field label={cfg.party.label} error={errs.party}><Control f={{ key: "party", label: cfg.party.label, source: cfg.party.source }} value={party} onChange={setParty} /></Field>}
          {cfg.fields.map((f) => <Field key={f.key} label={f.label} error={errs[`details.${f.key}`]}><Control f={f} value={details[f.key]} onChange={(v) => setDetails({ ...details, [f.key]: v })} /></Field>)}
          {cfg.amount === "manual" && <Field label="Amount" error={errs.amount}><Input type="number" step="0.01" min="0" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>}
        </div>
        {cfg.lines && (
          <div>
            <div className="mb-1 text-sm font-bold">Lines</div>
            {/* On a phone each line is its own card with labelled fields; from tablet width up it's a compact grid. */}
            {(() => {
              const cols = { "--cols": `repeat(${cfg.lines!.length}, minmax(0, 1fr)) 4.5rem` } as React.CSSProperties;
              return (
                <div className="space-y-2">
                  <div className="hidden gap-2 px-1 text-xs font-bold text-ink-soft sm:grid sm:[grid-template-columns:var(--cols)]" style={cols}>
                    {cfg.lines!.map((f) => <span key={f.key}>{f.label}</span>)}<span />
                  </div>
                  {lines.map((l, i) => (
                    <div key={i} className="grid gap-2 rounded-lg border border-line bg-white p-3 sm:items-center sm:border-0 sm:bg-transparent sm:p-0 sm:[grid-template-columns:var(--cols)]" style={cols}>
                      {cfg.lines!.map((f) => (
                        <label key={f.key} className="block">
                          <span className="mb-1 block text-xs font-bold text-ink-soft sm:hidden">{f.label}</span>
                          <Control small f={f} value={l[f.key]} onChange={(v) => setLines(lines.map((x, j) => (j === i ? { ...x, [f.key]: v } : x)))} />
                        </label>
                      ))}
                      <button type="button" className="text-left text-xs font-bold text-ink-soft hover:underline disabled:opacity-40 sm:text-right" disabled={lines.length === 1}
                        onClick={() => setLines(lines.filter((_, j) => j !== i))}>Remove</button>
                    </div>
                  ))}
                </div>
              );
            })()}
            {errs.lines && <p className="mt-1 text-xs text-red-600">{errs.lines}</p>}
            <div className="mt-2 flex items-center justify-between">
              <button type="button" className="text-sm font-bold text-teal-700 hover:underline" onClick={() => setLines([...lines, blank()])}>+ Add line</button>
              {cfg.amount === "lines" && <span className="text-sm">Total <b className="tabular-nums">{peso(total)}</b></span>}
            </div>
          </div>
        )}
        <Field label="Remarks" error={errs.remarks}><Input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></Field>
        <div className="flex justify-end gap-2 pt-2">
          <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" loading={busy}>{doc ? "Save changes" : "Save as draft"}</Button>
        </div>
      </form>
    </Modal>
  );
}

function Detail({ cfg, doc, onClose, onEdit, onChanged }: { cfg: Cfg; doc: Doc; onClose: () => void; onEdit: () => void; onChanged: () => void }) {
  const router = useRouter();
  const company = useCompany();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [reason, setReason] = useState("");
  async function run(path: string, body?: unknown) {
    setBusy(true); setError(null);
    try { await api(`/documents/${cfg.type}/${doc.id}/${path}`, { method: "POST", body }); onChanged(); }
    catch (e) { setError((e as ApiError).message); setBusy(false); }
  }
  async function convert(to: string) {
    setBusy(true); setError(null);
    try { const r = await api<{ type: string }>(`/documents/${cfg.type}/${doc.id}/convert`, { method: "POST", body: { to } }); router.push(`/docs/${r.type}`); }
    catch (e) { setError((e as ApiError).message); setBusy(false); }
  }
  function print() {
    printSheet({
      company, title: `${cfg.label} ${doc.doc_no}`, subtitle: `Status: ${label[doc.status]}`,
      meta: [["Date", doc.doc_date], ...(cfg.party ? [[cfg.party.label, doc.party ?? "—"] as [string, string]] : []),
        ...cfg.fields.map((f) => [f.label, show(doc.details?.[f.key], f)] as [string, string]),
        ...(doc.source_no ? [["From", doc.source_no] as [string, string]] : []), ["Remarks", doc.remarks ?? "—"]],
      head: cfg.lines?.map((f) => f.label), rows: cfg.lines ? doc.lines.map((l) => cfg.lines!.map((f) => show(l[f.key], f))) : undefined,
      numeric: cfg.lines?.flatMap((f, i) => (f.type === "number" ? [i] : [])),
      total: cfg.amount === "none" ? undefined : peso(doc.amount),
    });
  }
  const open = doc.status === "DRAFT" || doc.status === "APPROVED";
  const canConvert = (doc.status === "APPROVED" || doc.status === "POSTED") && cfg.convertTo.length > 0;
  return (
    <Modal title={`${cfg.label} ${doc.doc_no}`} onClose={onClose} wide>
      <div className="space-y-4">
        {error && <ErrorNote message={error} />}
        <div className="flex items-center justify-between"><Badge tone={tone[doc.status]}>{label[doc.status]}</Badge>
          {cfg.amount !== "none" && <b className="font-serif text-2xl tabular-nums">{peso(doc.amount)}</b>}</div>
        <dl className="grid gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
          <div><dt className="text-ink-soft">Date</dt><dd className="font-bold">{doc.doc_date}</dd></div>
          {cfg.party && <div><dt className="text-ink-soft">{cfg.party.label}</dt><dd className="font-bold">{doc.party ?? "—"}</dd></div>}
          {cfg.fields.map((f) => <div key={f.key}><dt className="text-ink-soft">{f.label}</dt><dd className="font-bold">{show(doc.details?.[f.key], f)}</dd></div>)}
          <div><dt className="text-ink-soft">Created by</dt><dd className="font-bold">{doc.created_by_name}</dd></div>
          {doc.approved_by_name && <div><dt className="text-ink-soft">Approved by</dt><dd className="font-bold">{doc.approved_by_name}</dd></div>}
          {doc.remarks && <div className="sm:col-span-2"><dt className="text-ink-soft">Remarks</dt><dd>{doc.remarks}</dd></div>}
          {doc.source_no && <div><dt className="text-ink-soft">Created from</dt><dd className="font-bold">{doc.source_no}</dd></div>}
          {doc.children.length > 0 && <div><dt className="text-ink-soft">Turned into</dt><dd className="font-bold">{doc.children.map((c) => c.doc_no).join(", ")}</dd></div>}
          {doc.cancel_reason && <div className="sm:col-span-2"><dt className="text-ink-soft">Cancelled because</dt><dd>{doc.cancel_reason}</dd></div>}
        </dl>
        {cfg.lines && (
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full min-w-[480px] text-sm">
              <thead className="bg-paper"><tr>{cfg.lines.map((f) => <th key={f.key} className="th">{f.label}</th>)}</tr></thead>
              <tbody className="divide-y divide-line">{doc.lines.map((l, i) => <tr key={i}>{cfg.lines!.map((f) => <td key={f.key} className="td">{show(l[f.key], f)}</td>)}</tr>)}</tbody>
            </table>
          </div>
        )}
        {cancelling ? (
          <div className="flex gap-2"><Input autoFocus placeholder="Why is it being cancelled?" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason" />
            <Button variant="danger" loading={busy} onClick={() => run("cancel", { reason })}>Cancel document</Button>
            <Button variant="ghost" onClick={() => setCancelling(false)}>Back</Button></div>
        ) : (
          <div className="flex flex-wrap justify-end gap-2 pt-1">
            <Button variant="ghost" onClick={print}>Print</Button>
            {canConvert && cfg.convertTo.map((c) => <Button key={c.type} variant="ghost" loading={busy} onClick={() => convert(c.type)}>Make {c.label.toLowerCase()}</Button>)}
            {open && (cfg.canWrite || cfg.canApprove) && <Button variant="ghost" onClick={() => setCancelling(true)}>Cancel…</Button>}
            {doc.status === "DRAFT" && cfg.canWrite && <Button variant="ghost" onClick={onEdit}>Edit</Button>}
            {doc.status === "DRAFT" && cfg.canApprove && <Button loading={busy} onClick={() => run("approve")}>Approve</Button>}
          </div>
        )}
      </div>
    </Modal>
  );
}

function PostToGl() {
  const { data, loading, error, reload } = useApi<{ items: (Doc & { doc_type: string })[] }>("/documents/gl/queue");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [done, setDone] = useState<number | null>(null);
  const items = data?.items ?? [];
  async function post() {
    setBusy(true); setErr(null); setDone(null);
    try { const r = await api<{ posted: number }>("/documents/gl/post", { method: "POST", body: { ids: [...picked] } }); setDone(r.posted); setPicked(new Set()); reload(); }
    catch (e) { setErr((e as ApiError).message); }
    setBusy(false);
  }
  return (
    <>
      <PageHeader title="Post To GL" subtitle="Approved vouchers and similar paperwork. Marking them posted makes them final. Sales, collections, purchases and stock are posted to the books automatically (see Accounting → Journal Entries)."
        actions={<Button disabled={!picked.size} loading={busy} onClick={post}>Post {picked.size || ""} selected</Button>} />
      {(error || err) && <div className="mb-4"><ErrorNote message={(error || err)!} /></div>}
      {done != null && <p className="mb-4 rounded-lg bg-logistics/10 px-3 py-2 text-sm font-bold text-logistics">{done} document{done === 1 ? "" : "s"} posted.</p>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !items.length ? <Empty title="Nothing to post" hint="Approved vouchers and other accounting documents show up here." /> : (
          <table className="w-full min-w-[640px]">
            <thead className="border-b border-line"><tr>
              <th className="th w-10"><input type="checkbox" aria-label="Select all" checked={picked.size === items.length} onChange={(e) => setPicked(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())} /></th>
              <th className="th">Document</th><th className="th">Date</th><th className="th">Party</th><th className="th text-right">Amount</th></tr></thead>
            <tbody className="divide-y divide-line">
              {items.map((d) => (
                <tr key={d.id}>
                  <td className="td"><input type="checkbox" aria-label={`Select ${d.doc_no}`} checked={picked.has(d.id)} onChange={() => { const n = new Set(picked); n.has(d.id) ? n.delete(d.id) : n.add(d.id); setPicked(n); }} /></td>
                  <td className="td font-bold">{d.doc_no}</td><td className="td text-sm">{d.doc_date}</td><td className="td text-sm">{d.party ?? "—"}</td><td className="td text-right tabular-nums">{peso(d.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </>
  );
}

function DocList({ type }: { type: string }) {
  const sp = useSearchParams();
  const [status, setStatus] = useState(sp.get("status") ?? "");
  const [search, setSearch] = useState("");
  const qs = new URLSearchParams({ ...(status ? { status } : {}), ...(search ? { search } : {}) }).toString();
  const { data, loading, error, reload } = useApi<Cfg>(`/documents/${type}${qs ? `?${qs}` : ""}`);
  const [form, setForm] = useState<{ doc?: Doc } | null>(null);
  const [view, setView] = useState<string | null>(null);
  if (error && !data) return <ErrorNote message={error} />;
  if (!data) return <div className="panel"><Skeleton /></div>;
  const viewing = data.items.find((d) => d.id === view);

  return (
    <>
      <PageHeader title={data.label} subtitle={data.blurb} actions={data.canWrite && <Button onClick={() => setForm({})}><Plus className="h-4 w-4" />New</Button>} />
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Input className="max-w-xs" placeholder="Search by number or name" value={search} onChange={(e) => setSearch(e.target.value)} aria-label="Search" />
        <Select className="!w-44" value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status">
          {statuses.map((s) => <option key={s} value={s}>{s ? label[s] : "All statuses"}</option>)}
        </Select>
      </div>
      <div className="panel overflow-x-auto">
        {!data.items.length ? <Empty title="Nothing here yet" hint={data.canWrite ? "Use New to create the first one." : undefined} /> : (
          <table className="w-full min-w-[640px]">
            <thead className="border-b border-line"><tr>
              <th className="th">Number</th><th className="th">Date</th>{data.party && <th className="th">{data.party.label}</th>}
              {data.amount !== "none" && <th className="th text-right">Amount</th>}<th className="th">Status</th></tr></thead>
            <tbody className="divide-y divide-line">
              {data.items.map((d) => (
                <tr key={d.id} className={d.status === "CANCELLED" ? "bg-paper/50 text-ink-soft" : "hover:bg-paper/60"}>
                  <td className="td"><button className="font-bold text-teal-700 hover:underline" onClick={() => setView(d.id)}>{d.doc_no}</button></td>
                  <td className="td text-sm">{d.doc_date}</td>{data.party && <td className="td text-sm">{d.party ?? "—"}</td>}
                  {data.amount !== "none" && <td className="td text-right tabular-nums">{peso(d.amount)}</td>}
                  <td className="td"><Badge tone={tone[d.status]}>{label[d.status]}</Badge></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {viewing && !form && <Detail cfg={data} doc={viewing} onClose={() => setView(null)} onEdit={() => setForm({ doc: viewing })} onChanged={() => { setView(null); reload(); }} />}
      {form && <DocForm cfg={data} doc={form.doc} onClose={() => setForm(null)} onDone={() => { setForm(null); setView(null); reload(); }} />}
    </>
  );
}

export default function DocsPage() {
  const { type } = useParams<{ type: string }>();
  return <Suspense fallback={<div className="panel"><Skeleton /></div>}>{type === "post-to-gl" ? <PostToGl /> : <DocList key={type} type={type} />}</Suspense>;
}
