"use client";
import { ChevronLeft, ChevronRight, Plus } from "lucide-react";
import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";
import { Button, ErrorNote, Field, Input, Modal } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";

interface Ev { id: string; title: string; description: string | null; location: string | null; start_at: string; end_at: string; all_day: boolean; owner_id: string; owner_name: string; attendees: { id: string; name: string }[] }
type View = "day" | "week" | "month";

const day0 = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const addDays = (d: Date, n: number) => { const x = new Date(d); x.setDate(x.getDate() + n); return x; };
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
const pad = (n: number) => String(n).padStart(2, "0");
const local = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-PH", { hour: "numeric", minute: "2-digit" });

function range(view: View, cur: Date): [Date, Date] {
  if (view === "day") return [day0(cur), addDays(day0(cur), 1)];
  if (view === "week") { const s = addDays(day0(cur), -day0(cur).getDay()); return [s, addDays(s, 7)]; }
  const first = new Date(cur.getFullYear(), cur.getMonth(), 1); const s = addDays(first, -first.getDay());
  return [s, addDays(s, 42)];
}

function EventModal({ ev, start, people, canDelete, onClose, onSaved }: { ev?: Ev; start: Date; people: { id: string; name: string }[]; canDelete: boolean; onClose: () => void; onSaved: () => void }) {
  const init = ev ? { s: new Date(ev.start_at), e: new Date(ev.end_at) } : { s: new Date(start.getFullYear(), start.getMonth(), start.getDate(), 9), e: new Date(start.getFullYear(), start.getMonth(), start.getDate(), 10) };
  const [f, setF] = useState({ title: ev?.title ?? "", location: ev?.location ?? "", description: ev?.description ?? "", start: local(init.s), end: local(init.e), all_day: ev?.all_day ?? false });
  const [who, setWho] = useState<string[]>(ev?.attendees.map((a) => a.id) ?? []);
  const [error, setError] = useState<string | null>(null); const [errs, setErrs] = useState<Record<string, string>>({}); const [busy, setBusy] = useState(false);
  async function save(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError(null); setErrs({});
    const body = { title: f.title, location: f.location, description: f.description, all_day: f.all_day, attendees: who, start_at: new Date(f.start).toISOString(), end_at: new Date(f.end).toISOString() };
    try { await api(ev ? `/calendar/events/${ev.id}` : "/calendar/events", { method: ev ? "PUT" : "POST", body }); onSaved(); }
    catch (err) { const x = err as ApiError; setError(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {}); setBusy(false); }
  }
  async function remove() {
    setBusy(true);
    try { await api(`/calendar/events/${ev!.id}`, { method: "DELETE" }); onSaved(); } catch (err) { setError((err as ApiError).message); setBusy(false); }
  }
  return (
    <Modal title={ev ? "Edit event" : "New event"} onClose={onClose} wide>
      <form onSubmit={save} className="space-y-4" noValidate>
        {error && <ErrorNote message={error} />}
        <Field label="Title" error={errs.title}><Input autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></Field>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Starts"><Input type="datetime-local" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
          <Field label="Ends" error={errs.end_at}><Input type="datetime-local" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.all_day} onChange={(e) => setF({ ...f, all_day: e.target.checked })} />All day</label>
        <Field label="Location"><Input value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} /></Field>
        <Field label="Notes"><Input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <fieldset><legend className="mb-1 text-sm font-bold">Invite</legend>
          <div className="grid max-h-40 gap-1 overflow-y-auto sm:grid-cols-2">{people.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={who.includes(p.id)} onChange={(e) => setWho(e.target.checked ? [...who, p.id] : who.filter((x) => x !== p.id))} />{p.name}</label>))}</div></fieldset>
        <div className="flex justify-between gap-2">
          <div>{ev && canDelete && <Button type="button" variant="ghost" onClick={remove} disabled={busy}>Delete</Button>}</div>
          <div className="flex gap-2"><Button type="button" variant="ghost" onClick={onClose}>Cancel</Button><Button type="submit" loading={busy}>Save</Button></div>
        </div>
      </form>
    </Modal>
  );
}

export default function CalendarPage() {
  const { user, can } = useAuth();
  const everybody = can("management");
  const [view, setView] = useState<View>("month");
  const [cur, setCur] = useState(() => day0(new Date()));
  const [scope, setScope] = useState<"me" | "all">("me");
  const [picked, setPicked] = useState<string[] | null>(null);
  const [modal, setModal] = useState<{ ev?: Ev; start: Date } | null>(null);
  const peopleData = useApi<{ items: { id: string; name: string }[] }>("/calendar/people").data?.items;
  const people = useMemo(() => peopleData ?? [], [peopleData]);
  useEffect(() => { if (people.length && picked === null) setPicked(people.map((p) => p.id)); }, [people, picked]);
  const [from, to] = range(view, cur);
  const qs = new URLSearchParams({ from: from.toISOString(), to: to.toISOString(), scope });
  if (scope === "all" && picked && picked.length !== people.length) qs.set("users", picked.join(",") || "00000000-0000-0000-0000-000000000000");
  const { data, error, reload } = useApi<{ items: Ev[] }>(`/calendar/events?${qs}`);
  const events = data?.items ?? [];
  const forDay = (d: Date) => events.filter((e) => { const s = new Date(e.start_at), en = new Date(e.end_at); return day0(s) <= d && d <= day0(en); });
  const step = (n: number) => setCur(view === "month" ? new Date(cur.getFullYear(), cur.getMonth() + n, 1) : addDays(cur, n * (view === "week" ? 7 : 1)));
  const title = view === "month" ? cur.toLocaleDateString("en-PH", { month: "long", year: "numeric" })
    : view === "day" ? cur.toLocaleDateString("en-PH", { weekday: "long", month: "long", day: "numeric", year: "numeric" })
    : `${from.toLocaleDateString("en-PH", { month: "short", day: "numeric" })} – ${addDays(to, -1).toLocaleDateString("en-PH", { month: "short", day: "numeric", year: "numeric" })}`;
  const days = useMemo(() => Array.from({ length: Math.round((+to - +from) / 864e5) }, (_, i) => addDays(from, i)), [from.getTime(), to.getTime()]); // eslint-disable-line react-hooks/exhaustive-deps

  const chip = (e: Ev) => (
    <button key={e.id} onClick={() => setModal({ ev: e, start: new Date(e.start_at) })} className="mb-1 block w-full truncate rounded bg-teal-50 px-2 py-1 text-left text-xs font-bold text-teal-700 hover:bg-teal-100">
      {!e.all_day && <span className="mr-1 font-normal">{time(e.start_at)}</span>}{e.title}</button>);

  return (
    <div className="grid gap-6 lg:grid-cols-[15rem_1fr]">
      <aside className="space-y-4">
        <Button onClick={() => setModal({ start: cur })} className="w-full"><Plus className="h-4 w-4" />New event</Button>
        <div className="panel p-3">
          <div className="mb-2 text-sm font-bold">{cur.toLocaleDateString("en-PH", { month: "long", year: "numeric" })}</div>
          <div className="grid grid-cols-7 gap-0.5 text-center text-xs">
            {["S", "M", "T", "W", "T", "F", "S"].map((d, i) => <div key={i} className="py-1 text-ink-soft">{d}</div>)}
            {range("month", cur)[0] && Array.from({ length: 42 }, (_, i) => addDays(range("month", cur)[0], i)).map((d) => (
              <button key={+d} onClick={() => setCur(d)} aria-label={d.toDateString()}
                className={clsx("rounded py-1", d.getMonth() !== cur.getMonth() && "text-ink-soft/50", sameDay(d, cur) ? "bg-teal-600 font-bold text-white" : sameDay(d, new Date()) ? "font-bold text-teal-700" : "hover:bg-paper")}>{d.getDate()}</button>))}
          </div>
        </div>
        <div className="panel p-3 text-sm">
          <div className="mb-2 font-bold">Show calendar of</div>
          <label className="flex items-center gap-2"><input type="radio" checked={scope === "me"} onChange={() => setScope("me")} />Me ({user?.name})</label>
          {everybody && <label className="mt-1 flex items-center gap-2"><input type="radio" checked={scope === "all"} onChange={() => setScope("all")} />Everybody</label>}
          {everybody && scope === "all" && (
            <div className="mt-2 max-h-48 space-y-1 overflow-y-auto border-t border-line pt-2">{people.map((p) => (
              <label key={p.id} className="flex items-center gap-2"><input type="checkbox" checked={picked?.includes(p.id) ?? true} onChange={(e) => setPicked(e.target.checked ? [...(picked ?? []), p.id] : (picked ?? []).filter((x) => x !== p.id))} />{p.name}</label>))}</div>)}
        </div>
      </aside>
      <section>
        <div className="mb-4 flex flex-wrap items-center gap-3">
          <button aria-label="Previous" className="rounded-lg border border-line p-2 hover:bg-paper" onClick={() => step(-1)}><ChevronLeft className="h-4 w-4" /></button>
          <button className="rounded-lg border border-line px-3 py-2 text-sm font-bold hover:bg-paper" onClick={() => setCur(day0(new Date()))}>Today</button>
          <button aria-label="Next" className="rounded-lg border border-line p-2 hover:bg-paper" onClick={() => step(1)}><ChevronRight className="h-4 w-4" /></button>
          <h1 className="text-lg font-bold">{title}</h1>
          <div className="ml-auto flex overflow-hidden rounded-lg border border-line text-sm font-bold">
            {(["day", "week", "month"] as View[]).map((v) => <button key={v} onClick={() => setView(v)} className={clsx("px-3 py-2 capitalize", view === v ? "bg-navy text-white" : "hover:bg-paper")}>{v}</button>)}</div>
        </div>
        {error && <ErrorNote message={error} />}
        {view === "day" ? (
          <div className="panel divide-y divide-line">{!forDay(cur).length ? <p className="p-6 text-sm text-ink-soft">Nothing on this day.</p> : forDay(cur).map((e) => (
            <button key={e.id} onClick={() => setModal({ ev: e, start: cur })} className="block w-full p-4 text-left hover:bg-paper/60">
              <div className="font-bold">{e.title}</div><div className="text-sm text-ink-soft">{e.all_day ? "All day" : `${time(e.start_at)} – ${time(e.end_at)}`}{e.location ? ` · ${e.location}` : ""} · {e.owner_name}</div></button>))}</div>
        ) : (
          <div className="panel overflow-x-auto"><div className="grid min-w-[700px] grid-cols-7">
            {["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].map((d) => <div key={d} className="border-b border-line bg-paper px-2 py-2 text-xs font-bold text-ink-soft">{d}</div>)}
            {days.map((d) => (
              <div key={+d} onDoubleClick={() => setModal({ start: d })} className={clsx("border-b border-r border-line p-1.5", view === "week" ? "min-h-[14rem]" : "min-h-[6.5rem]", view === "month" && d.getMonth() !== cur.getMonth() && "bg-paper/60")}>
                <div className={clsx("mb-1 text-xs", sameDay(d, new Date()) ? "font-bold text-teal-700" : "text-ink-soft")}>{d.getDate()}</div>
                {forDay(d).slice(0, view === "week" ? 20 : 3).map(chip)}
                {view === "month" && forDay(d).length > 3 && <button className="text-xs text-ink-soft hover:underline" onClick={() => { setCur(d); setView("day"); }}>+{forDay(d).length - 3} more</button>}
              </div>))}
          </div></div>
        )}
        <p className="mt-2 text-xs text-ink-soft">Double-click a day to add an event on it.</p>
      </section>
      {modal && <EventModal ev={modal.ev} start={modal.start} people={people} canDelete={!modal.ev || modal.ev.owner_id === user?.id || everybody} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
    </div>
  );
}
