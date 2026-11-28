"use client";
import Link from "next/link";
import { useState } from "react";
import { Button, ErrorNote, PageHeader } from "@/components/ui";
import { ApiError, api } from "@/lib/api";

export default function RunSchedulerPage() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<{ created: boolean; rfqs?: { id: string; po_no: string; supplier_name: string; items: number }[]; doc_no?: string; items?: number; message?: string } | null>(null);
  async function run() {
    setBusy(true); setError(null);
    try { setResult(await api("/stock/run-scheduler", { method: "POST", body: {} })); }
    catch (e) { setError((e as ApiError).message); }
    setBusy(false);
  }
  return (
    <>
      <PageHeader title="Run Scheduler" subtitle="Checks warehouse stock against each item's reorder level and drafts one RFQ per vendor for everything that is low." />
      <div className="panel max-w-xl space-y-4 p-6">
        <p className="text-sm text-ink-soft">Each low item is requested up to twice its reorder level, using the vendor and price of its last order. The RFQs are saved as drafts for you to review, send and confirm. Items that were never ordered before have no vendor, so they go on one draft Purchase Request instead. Items already on an open RFQ are skipped.</p>
        {error && <ErrorNote message={error} />}
        <Button onClick={run} loading={busy}>Run scheduler now</Button>
        {result && (!result.created
          ? <p className="rounded-lg bg-paper p-3 text-sm font-bold">{result.message}</p>
          : <div className="space-y-2 rounded-lg bg-logistics/10 p-3 text-sm text-logistics">
              {result.rfqs?.map((r) => <p key={r.id} className="font-bold">RFQ <Link className="underline" href={`/purchasing/${r.id}`}>{r.po_no}</Link> for {r.supplier_name}, {r.items} item{r.items === 1 ? "" : "s"}.</p>)}
              {result.doc_no && <p className="font-bold">Draft {result.doc_no} created for {result.items} item{result.items === 1 ? "" : "s"} with no vendor yet. <Link className="underline" href="/docs/purchase-request">Open purchase requests</Link></p>}
              {!!result.rfqs?.length && <p><Link className="underline" href="/purchasing?view=rfq">Open all RFQs</Link></p>}
            </div>)}
      </div>
    </>
  );
}
