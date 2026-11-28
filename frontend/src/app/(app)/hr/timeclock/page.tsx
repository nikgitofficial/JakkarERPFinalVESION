"use client";
import { useState } from "react";
import { Badge, Button, Empty, ErrorNote, Field, Input, Modal, PageHeader, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Device { id: string; name: string; is_active: boolean; last_seen_at: string | null; created_by_name: string | null }

export default function TimeClockPhonesPage() {
  const { can } = useAuth();
  const { data, loading, error, reload } = useApi<{ items: Device[] }>("/hr/timeclock/devices");
  const [name, setName] = useState(""); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<{ name: string; key: string } | null>(null);
  async function add(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setErr(null);
    try { const r = await api<{ name: string; key: string }>("/hr/timeclock/devices", { method: "POST", body: { name } }); setCreated(r); setName(""); reload(); } catch (x) { setErr((x as ApiError).fields ? "Give the phone a name" : (x as ApiError).message); }
    setBusy(false);
  }
  async function toggle(d: Device) { setErr(null); try { await api(`/hr/timeclock/devices/${d.id}`, { method: "PATCH", body: { isActive: !d.is_active } }); reload(); } catch (x) { setErr((x as ApiError).message); } }
  return (
    <>
      <PageHeader title="Time clock phones" subtitle="Each phone running the Jakkar Time Clock app has its own key. Switch a phone off here if it is lost." />
      {(err || error) && <div className="mb-4"><ErrorNote message={(err || error)!} /></div>}
      {can("hr") && <form onSubmit={add} className="panel mb-6 flex flex-wrap items-end gap-3 p-5" noValidate>
        <div className="min-w-[16rem] flex-1"><Field label="New phone"><Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Warehouse gate phone" /></Field></div><Button type="submit" loading={busy}>Create setup key</Button></form>}
      <div className="panel overflow-x-auto">
        {loading && !data ? <Skeleton /> : !data?.items.length ? <Empty title="No phones set up yet" /> : (
          <table className="w-full min-w-[560px] text-sm"><thead className="border-b border-line"><tr><th className="th">Phone</th><th className="th">Last used</th><th className="th">Status</th><th className="th"><span className="sr-only">Actions</span></th></tr></thead>
            <tbody className="divide-y divide-line">{data.items.map((d) => (
              <tr key={d.id}><td className="td font-bold">{d.name}<div className="text-xs font-normal text-ink-soft">Created by {d.created_by_name ?? "—"}</div></td>
                <td className="td">{d.last_seen_at ? new Date(d.last_seen_at).toLocaleString("en-PH") : "Never"}</td><td className="td"><Badge tone={d.is_active ? "good" : "bad"}>{d.is_active ? "Active" : "Switched off"}</Badge></td>
                <td className="td text-right">{can("hr") && <Button variant="ghost" onClick={() => toggle(d)}>{d.is_active ? "Switch off" : "Switch on"}</Button>}</td></tr>))}</tbody></table>)}
      </div>
      <section className="panel mt-6 p-5 text-sm"><h2 className="mb-2 font-bold">Setting up a phone</h2>
        <ol className="list-decimal space-y-1 pl-5 text-ink-soft"><li>Install the Jakkar Time Clock app on the phone.</li><li>Create a setup key above and copy it. It is shown only once.</li><li>In the app, enter the server address (your backend, for example <code>http://192.168.1.84:4000</code>) and the setup key.</li><li>Give each employee a PIN on their record (Employment tab). They enter it on the phone and take a photo.</li></ol></section>
      {created && <Modal title="Setup key" onClose={() => setCreated(null)}>
        <p className="mb-3 text-sm">Copy this key into the app on <b>{created.name}</b>. It is shown only once; if you lose it, create a new one.</p>
        <div className="break-all rounded-lg bg-paper p-3 font-mono text-sm" data-testid="device-key">{created.key}</div>
        <div className="mt-4 flex justify-end gap-2"><Button variant="ghost" onClick={() => navigator.clipboard?.writeText(created.key)}>Copy</Button><Button onClick={() => setCreated(null)}>Done</Button></div></Modal>}
    </>
  );
}
