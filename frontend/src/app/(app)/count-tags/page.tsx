"use client";
import { Printer } from "lucide-react";
import { useState } from "react";
import { Button, ErrorNote, Field, PageHeader, Select } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { printHtml, renderTags } from "@/lib/print";

interface Ov { id: string; name: string }
interface Row { sku: string; name: string; location_name: string; qty_pcs: number }

export default function CountTagsPage() {
  const { data } = useApi<{ items: Ov[] }>("/stock/overview");
  const [loc, setLoc] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function print() {
    setBusy(true); setError(null);
    try {
      const { rows } = await api<{ rows: Row[] }>(`/stock/inventory-report?locationId=${loc}`);
      if (!rows.length) setError("Nothing is stocked there, so there are no tags to print.");
      else printHtml(renderTags(`Count tags — ${rows[0].location_name}`, rows.map((r) => ({ sku: r.sku, name: r.name, where: r.location_name, qty: r.qty_pcs }))));
    } catch (e) { setError((e as ApiError).message); }
    setBusy(false);
  }
  return (
    <>
      <PageHeader title="Print Count Tags" subtitle="One tag per item in a warehouse or truck, with space to write the counted quantity." />
      <div className="panel max-w-xl space-y-4 p-6">
        {error && <ErrorNote message={error} />}
        <Field label="Warehouse or truck"><Select value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">Choose…</option>{data?.items.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
        <Button onClick={print} loading={busy} disabled={!loc}><Printer className="h-4 w-4" />Print tags</Button>
      </div>
    </>
  );
}
