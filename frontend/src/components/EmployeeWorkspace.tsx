"use client";
import { Plus, Printer, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useConfirm } from "@/components/ConfirmDialog";
import { Badge, Button, ErrorNote, Field, Input, Modal, PageHeader, Select, Skeleton } from "@/components/ui";
import { ApiError, api, useApi } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { useCompany } from "@/lib/company";
import { day } from "@/lib/dates";
import { CIVIL, DOC_TYPES, EDU_LEVEL, EMPLOYMENT, Employee, RELATION, SEPARATION, fmtPagibig, fmtPhilhealth, fmtSss, fmtTin, rateLabel, statusTone } from "@/lib/hr";
import { printSheet } from "@/lib/print";
import { peso } from "@/lib/units";

type Row = Record<string, any>;
interface Detail { employee: Employee; family: Row[]; education: Row[]; work: Row[]; documents: Row[]; rateHistory: Row[]; estimate: Est }
interface Est { sss: { employee: number; employer: number; msc: number }; philhealth: { employee: number; employer: number }; pagibig: { employee: number; employer: number };
  withholdingTax: number; grossMonthly: number; deductionsMonthly: number; netMonthly: number; netPerCutoff: number }
interface Rates { monthly: number; semiMonthly: number; daily: number; hourly: number; annual: number; weekly: number }

const s = (v: unknown) => (v == null ? "" : String(v));
const blank = {
  lastName: "", firstName: "", middleName: "", suffix: "", birthdate: "", birthplace: "", sex: "MALE", civilStatus: "SINGLE", citizenship: "Filipino", religion: "", bloodType: "",
  mobileNo: "", email: "", address: "", city: "", province: "", zip: "", permanentAddress: "", fatherName: "", motherMaidenName: "", spouseName: "", spouseOccupation: "",
  emergencyName: "", emergencyRelation: "", emergencyPhone: "", emergencyAddress: "", tin: "", sssNo: "", philhealthNo: "", pagibigNo: "", umidNo: "",
  departmentId: "", positionId: "", branchId: "", supervisorId: "", employmentStatus: "PROBATIONARY", dateHired: "", regularizationDate: "",
  payType: "MONTHLY", basicRate: "", hoursPerDay: "8", daysPerYear: "313", allowanceMonthly: "0", payFrequency: "SEMI_MONTHLY", payMethod: "CASH", bankName: "", bankAccountNo: "",
  deductSss: true, deductPhilhealth: true, deductPagibig: true, minimumWageEarner: false, sssAmount: "", philhealthAmount: "", pagibigAmount: "", taxAmount: "", shiftStart: "08:00", shiftEnd: "17:00", breakMinutes: "60", notes: "", rateReason: "",
};
type F = typeof blank;
const fromEmployee = (e: Employee): F => ({
  lastName: e.last_name, firstName: e.first_name, middleName: s(e.middle_name), suffix: s(e.suffix), birthdate: e.birthdate, birthplace: s(e.birthplace), sex: e.sex, civilStatus: e.civil_status,
  citizenship: e.citizenship, religion: s(e.religion), bloodType: s(e.blood_type), mobileNo: s(e.mobile_no), email: s(e.email), address: s(e.address), city: s(e.city), province: s(e.province), zip: s(e.zip),
  permanentAddress: s(e.permanent_address), fatherName: s(e.father_name), motherMaidenName: s(e.mother_maiden_name), spouseName: s(e.spouse_name), spouseOccupation: s(e.spouse_occupation),
  emergencyName: s(e.emergency_name), emergencyRelation: s(e.emergency_relation), emergencyPhone: s(e.emergency_phone), emergencyAddress: s(e.emergency_address),
  tin: s(e.tin), sssNo: s(e.sss_no), philhealthNo: s(e.philhealth_no), pagibigNo: s(e.pagibig_no), umidNo: s(e.umid_no),
  departmentId: s(e.department_id), positionId: s(e.position_id), branchId: s(e.branch_id), supervisorId: s(e.supervisor_id), employmentStatus: e.employment_status, dateHired: e.date_hired,
  regularizationDate: s(e.regularization_date), payType: e.pay_type, basicRate: s(e.basic_rate), hoursPerDay: s(e.hours_per_day), daysPerYear: s(e.days_per_year), allowanceMonthly: s(e.allowance_monthly),
  payFrequency: e.pay_frequency, payMethod: e.pay_method, bankName: s(e.bank_name), bankAccountNo: s(e.bank_account_no),
  deductSss: e.deduct_sss, deductPhilhealth: e.deduct_philhealth, deductPagibig: e.deduct_pagibig, minimumWageEarner: e.minimum_wage_earner, sssAmount: s(e.sss_amount), philhealthAmount: s(e.philhealth_amount), pagibigAmount: s(e.pagibig_amount), taxAmount: s(e.tax_amount), shiftStart: e.shift_start, shiftEnd: e.shift_end, breakMinutes: s(e.break_minutes), notes: s(e.notes), rateReason: "",
});
const NUM = new Set(["basicRate", "hoursPerDay", "daysPerYear", "allowanceMonthly", "breakMinutes"]);
const payload = (f: F) => Object.fromEntries(Object.entries(f).map(([k, v]) => [k, NUM.has(k) ? Number(v || 0) : v]));

const TABS = ["Personal", "Family", "Government IDs", "Employment", "Compensation", "Education & work", "201 documents"] as const;
type Tab = (typeof TABS)[number];

// ---- A table of rows the user edits in place and saves in one go -------------------------
interface Col { key: string; label: string; type?: "text" | "date" | "number" | "check" | "select"; options?: Record<string, string>; list?: string[]; width?: string }
function ListEditor({ id, path, cols, rows: initial, blank: blankRow, onSaved, canEdit, hint }: { id: string; path: string; cols: Col[]; rows: Row[]; blank: Row; onSaved: () => void; canEdit: boolean; hint?: string }) {
  const [rows, setRows] = useState<Row[]>(initial);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [saved, setSaved] = useState(false);
  useEffect(() => setRows(initial), [initial]);
  const set = (i: number, k: string, v: any) => { setSaved(false); setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r))); };
  async function save() {
    setBusy(true); setErr(null);
    try {
      const items = rows.map((r) => Object.fromEntries(cols.map((c) => [camel(c.key), c.type === "check" ? !!r[c.key] : c.type === "number" ? (r[c.key] === "" || r[c.key] == null ? null : Number(r[c.key])) : r[c.key] === "" ? null : r[c.key]])));
      await api(`/hr/employees/${id}/${path}`, { method: "PUT", body: { items } }); setSaved(true); onSaved();
    } catch (e) { const x = e as ApiError; setErr(x.fields ? "Please complete the highlighted rows (a name or school is required)" : x.message); }
    setBusy(false);
  }
  const listId = (c: Col) => `dl-${path}-${c.key}`;
  return (
    <div className="space-y-3">
      {hint && <p className="text-sm text-ink-soft">{hint}</p>}
      {err && <ErrorNote message={err} />}
      <div className="overflow-x-auto rounded-lg border border-line">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="bg-paper"><tr>{cols.map((c) => <th key={c.key} className="th" style={{ width: c.width }}>{c.label}</th>)}<th className="th"><span className="sr-only">Remove</span></th></tr></thead>
          <tbody className="divide-y divide-line">
            {rows.length === 0 && <tr><td className="td text-ink-soft" colSpan={cols.length + 1}>Nothing added yet.</td></tr>}
            {rows.map((r, i) => (
              <tr key={i}>
                {cols.map((c) => (
                  <td key={c.key} className="px-2 py-1.5">
                    {c.type === "select" ? <Select aria-label={c.label} disabled={!canEdit} value={r[c.key] ?? ""} onChange={(e) => set(i, c.key, e.target.value)}>{Object.entries(c.options!).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
                      : c.type === "check" ? <input type="checkbox" aria-label={c.label} disabled={!canEdit} checked={!!r[c.key]} onChange={(e) => set(i, c.key, e.target.checked)} />
                      : <><Input aria-label={c.label} disabled={!canEdit} type={c.type === "date" ? "date" : "text"} inputMode={c.type === "number" ? "numeric" : undefined} list={c.list ? listId(c) : undefined}
                          value={r[c.key] ?? ""} onChange={(e) => set(i, c.key, c.type === "number" ? e.target.value.replace(/\D/g, "") : e.target.value)} />
                        {c.list && <datalist id={listId(c)}>{c.list.map((o) => <option key={o} value={o} />)}</datalist>}</>}
                  </td>))}
                <td className="px-2 text-right">{canEdit && <button aria-label="Remove row" className="rounded p-1 text-ink-soft hover:bg-paper hover:text-red-600" onClick={() => { setSaved(false); setRows(rows.filter((_, j) => j !== i)); }}><Trash2 className="h-4 w-4" /></button>}</td>
              </tr>))}
          </tbody>
        </table>
      </div>
      {canEdit && <div className="flex items-center gap-3"><Button variant="ghost" onClick={() => { setSaved(false); setRows([...rows, { ...blankRow }]); }}><Plus className="h-4 w-4" />Add row</Button><Button onClick={save} loading={busy}>Save list</Button>{saved && <span role="status" className="text-sm font-bold text-teal-700">Saved</span>}</div>}
    </div>
  );
}
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const Grid = ({ children }: { children: React.ReactNode }) => <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{children}</div>;
const Sub = ({ children }: { children: React.ReactNode }) => <h3 className="mb-3 mt-6 border-b border-line pb-1 text-sm font-bold uppercase tracking-wide text-ink-soft first:mt-0">{children}</h3>;

export function EmployeeWorkspace({ id }: { id?: string }) {
  const router = useRouter(); const { can } = useAuth(); const confirm = useConfirm(); const company = useCompany();
  const canEdit = can("hr");
  const { data, loading, error, reload } = useApi<Detail>(id ? `/hr/employees/${id}` : null);
  const depts = useApi<{ items: { id: string; name: string; is_active: boolean }[] }>("/setup/department");
  const minWage = useApi<{ daily: number | null; minimumWageEmployees: number }>("/hr/minimum-wage");
  const positions = useApi<{ items: { id: string; name: string; is_active: boolean }[] }>("/setup/position");
  const branches = useApi<{ items: { id: string; name: string; is_active: boolean }[] }>("/setup/branches");
  const people = useApi<{ items: Employee[] }>("/hr/employees?status=ACTIVE");
  const [tab, setTab] = useState<Tab>("Personal");
  const [f, setF] = useState<F>(blank);
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<string | null>(null); const [errs, setErrs] = useState<Record<string, string>>({}); const [note, setNote] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const [calc, setCalc] = useState<{ rates: Rates; estimate: Est } | null>(null);
  useEffect(() => { if (data) setF(fromEmployee(data.employee)); }, [data]);

  const set = (k: keyof F) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const num = (k: keyof F) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/[^\d.]/g, "") });
  const digitsOnly = (k: keyof F) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value.replace(/[^\d-]/g, "") });
  const T = (k: keyof F, label: string, o: { hint?: string; type?: string; ph?: string; onChange?: any; inputMode?: "numeric" | "decimal" } = {}) => (
    <Field label={label} hint={o.hint} error={errs[k]}><Input disabled={!canEdit} type={o.type} placeholder={o.ph} inputMode={o.inputMode} value={f[k] as string} onChange={o.onChange ?? set(k)} /></Field>);
  const S = (k: keyof F, label: string, opts: Record<string, string>, blankLabel?: string) => (
    <Field label={label} error={errs[k]}><Select disabled={!canEdit} value={f[k] as string} onChange={set(k)}>{blankLabel !== undefined && <option value="">{blankLabel}</option>}{Object.entries(opts).map(([v, l]) => <option key={v} value={v}>{l}</option>)}</Select></Field>);
  const lookup = (items?: { id: string; name: string; is_active: boolean }[]) => Object.fromEntries((items ?? []).filter((i) => i.is_active || [f.departmentId, f.positionId, f.branchId].includes(i.id)).map((i) => [i.id, i.name]));
  const Chk = (k: "deductSss" | "deductPhilhealth" | "deductPagibig" | "minimumWageEarner", label: string) => (
    <label className="flex items-center gap-2 text-sm"><input type="checkbox" disabled={!canEdit} checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} />{label}</label>);

  // Live pay figures while the rate fields change.
  const rateKey = JSON.stringify([f.payType, f.basicRate, f.hoursPerDay, f.daysPerYear, f.allowanceMonthly, f.deductSss, f.deductPhilhealth, f.deductPagibig, f.minimumWageEarner, f.sssAmount, f.philhealthAmount, f.pagibigAmount, f.taxAmount]);
  useEffect(() => {
    if (!Number(f.hoursPerDay) || !Number(f.daysPerYear)) return;
    const t = setTimeout(() => { api<{ rates: Rates; estimate: Est }>("/hr/estimate", { method: "POST", body: payload(f) }).then(setCalc).catch(() => setCalc(null)); }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rateKey]);

  const age = useMemo(() => { if (!f.birthdate) return null; const b = new Date(`${f.birthdate}T00:00:00`); const n = new Date(); let a = n.getFullYear() - b.getFullYear(); if (n < new Date(n.getFullYear(), b.getMonth(), b.getDate())) a--; return a; }, [f.birthdate]);

  async function save() {
    setBusy(true); setErr(null); setErrs({}); setNote(null);
    try {
      if (id) { await api(`/hr/employees/${id}`, { method: "PATCH", body: payload(f) }); setNote("Saved"); reload(); }
      else { const r = await api<{ id: string }>("/hr/employees", { method: "POST", body: payload(f) }); router.push(`/hr/employees/${r.id}`); return; }
    } catch (e) {
      const x = e as ApiError; setErr(x.fields ? "Please fix the highlighted fields" : x.message); setErrs(x.fields ?? {});
      const first = Object.keys(x.fields ?? {})[0];
      if (first) setTab(["tin", "sssNo", "philhealthNo", "pagibigNo", "umidNo"].includes(first) ? "Government IDs" : ["departmentId", "positionId", "dateHired", "employmentStatus"].includes(first) ? "Employment" : ["basicRate", "hoursPerDay", "daysPerYear", "allowanceMonthly"].includes(first) ? "Compensation" : "Personal");
    }
    setBusy(false);
  }

  if (id && loading && !data) return <Skeleton />;
  if (id && !data) return <ErrorNote message={error ?? "Employee not found"} />;
  const e = data?.employee;
  const rate = calc?.rates ?? (e ? { monthly: e.monthly_salary, semiMonthly: e.semi_monthly_salary, daily: e.daily_rate, hourly: e.hourly_rate, annual: e.monthly_salary * 12, weekly: 0 } : null);
  const est = calc?.estimate ?? data?.estimate ?? null;

  function print() {
    if (!e) return;
    printSheet({ company, title: `Employee 201 file: ${e.full_name}`, subtitle: e.employee_no,
      meta: [["Birthdate / age", `${day(e.birthdate)} · ${e.age}`], ["Birthplace", e.birthplace ?? "—"], ["Sex / civil status", `${e.sex} · ${CIVIL[e.civil_status]}`], ["Address", [e.address, e.city, e.province, e.zip].filter(Boolean).join(", ") || "—"],
        ["Mobile / email", [e.mobile_no, e.email].filter(Boolean).join(" · ") || "—"], ["Father", e.father_name ?? "—"], ["Mother (maiden name)", e.mother_maiden_name ?? "—"], ["Spouse", e.spouse_name ?? "—"],
        ["Emergency contact", [e.emergency_name, e.emergency_relation, e.emergency_phone].filter(Boolean).join(" · ") || "—"],
        ["TIN", fmtTin(e.tin)], ["SSS", fmtSss(e.sss_no)], ["PhilHealth", fmtPhilhealth(e.philhealth_no)], ["Pag-IBIG", fmtPagibig(e.pagibig_no)],
        ["Department / position", `${e.department_name ?? "—"} / ${e.position_name ?? "—"}`], ["Employment", `${EMPLOYMENT[e.employment_status]} · hired ${day(e.date_hired)}`],
        ["Pay", `${peso(e.monthly_salary)} a month · ${peso(e.semi_monthly_salary)} a half month · ${peso(e.daily_rate)} a day · ${peso(e.hourly_rate)} an hour`]],
      head: ["Relation", "Family member", "Birthdate"], rows: (data?.family ?? []).map((m) => [RELATION[m.relation as keyof typeof RELATION], m.name, m.birthdate ? day(m.birthdate) : ""]), footer: "Confidential: contains pay and government numbers." });
  }
  async function separate(ev: React.FormEvent<HTMLFormElement>) {
    ev.preventDefault(); const d = new FormData(ev.currentTarget);
    try { await api(`/hr/employees/${id}/separate`, { method: "POST", body: { status: d.get("status"), separationDate: d.get("date"), reason: d.get("reason") || null } }); setLeaving(false); reload(); }
    catch (x) { setErr((x as ApiError).message); setLeaving(false); }
  }
  async function reinstate() {
    if (!(await confirm({ title: "Reinstate this employee?", message: "They become active again and the separation details are cleared.", confirmLabel: "Reinstate" }))) return;
    try { await api(`/hr/employees/${id}/reinstate`, { method: "POST", body: {} }); reload(); } catch (x) { setErr((x as ApiError).message); }
  }

  const lists = id && data ? data : null;
  return (
    <>
      <PageHeader title={e ? e.full_name : "New employee"} subtitle={e ? `${e.employee_no} · ${e.position_name ?? "No position"} · ${e.department_name ?? "No department"}` : "The employee number is assigned automatically when you save."}
        actions={<div className="flex flex-wrap items-center gap-2">
          {e && <Badge tone={statusTone(e.status)}>{e.status === "ACTIVE" ? "Active" : e.status.replace("_", " ").toLowerCase().replace(/^./, (c) => c.toUpperCase())}</Badge>}
          {e && <Button variant="ghost" onClick={print}><Printer className="h-4 w-4" />Print 201</Button>}
          {e && canEdit && e.status === "ACTIVE" && <Button variant="ghost" onClick={() => setLeaving(true)}>Separate</Button>}
          {e && canEdit && e.status !== "ACTIVE" && <Button variant="ghost" onClick={reinstate}>Reinstate</Button>}
          {canEdit && tab !== "Family" && tab !== "Education & work" && tab !== "201 documents" && <Button onClick={save} loading={busy}>{id ? "Save changes" : "Create employee"}</Button>}
        </div>} />
      {err && <div className="mb-4"><ErrorNote message={err} /></div>}
      {note && <div role="status" className="mb-4 rounded-md bg-teal-50 px-4 py-2 text-sm font-bold text-teal-800">{note}</div>}
      {e?.status !== "ACTIVE" && e && <p className="mb-4 rounded-md bg-van-50 px-4 py-2 text-sm">Separated ({SEPARATION[e.status as keyof typeof SEPARATION]}) on {e.separation_date ? day(e.separation_date) : "—"}{e.separation_reason ? `: ${e.separation_reason}` : ""}</p>}

      <div role="tablist" className="mb-5 flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => { const locked = !id && ["Family", "Education & work", "201 documents"].includes(t); return (
          <button key={t} role="tab" aria-selected={tab === t} disabled={locked} title={locked ? "Save the employee first" : undefined} onClick={() => setTab(t)}
            className={`-mb-px border-b-2 px-4 py-2 text-sm font-bold ${tab === t ? "border-teal text-teal-700" : "border-transparent text-ink-soft hover:text-ink"} disabled:cursor-not-allowed disabled:opacity-40`}>{t}</button>); })}
      </div>

      <div className="panel p-6">
        {tab === "Personal" && <>
          <Sub>Name</Sub>
          <Grid>{T("lastName", "Last name *")}{T("firstName", "First name *")}{T("middleName", "Middle name")}{T("suffix", "Suffix", { ph: "Jr., III" })}</Grid>
          <Sub>Birth and civil details</Sub>
          <Grid>{T("birthdate", "Birthdate *", { type: "date", hint: age != null ? `Age: ${age}` : undefined })}{T("birthplace", "Birthplace")}{S("sex", "Sex *", { MALE: "Male", FEMALE: "Female" })}
            {S("civilStatus", "Civil status", CIVIL)}{T("citizenship", "Citizenship")}{T("religion", "Religion")}{T("bloodType", "Blood type", { ph: "O+" })}</Grid>
          <Sub>Contact</Sub>
          <Grid>{T("mobileNo", "Mobile number", { ph: "09xx xxx xxxx" })}{T("email", "Email")}</Grid>
          <Sub>Present address</Sub>
          <Grid>{T("address", "House no., street, barangay")}{T("city", "City / municipality")}{T("province", "Province")}{T("zip", "ZIP code")}</Grid>
          <div className="mt-4">{T("permanentAddress", "Permanent address", { hint: "If different from the present address" })}</div>
          <Sub>In case of emergency</Sub>
          <Grid>{T("emergencyName", "Contact person")}{T("emergencyRelation", "Relationship")}{T("emergencyPhone", "Phone")}{T("emergencyAddress", "Address")}</Grid>
          <Sub>Parents and spouse</Sub>
          <Grid>{T("fatherName", "Father's name")}{T("motherMaidenName", "Mother's maiden name")}{T("spouseName", "Spouse's name")}{T("spouseOccupation", "Spouse's occupation")}</Grid>
          <p className="mt-3 text-sm text-ink-soft">Siblings, children and other dependents go under the Family tab.</p>
        </>}

        {tab === "Family" && lists && <ListEditor id={id!} path="family" canEdit={canEdit} rows={lists.family.map((r) => ({ ...r, birthdate: r.birthdate ? String(r.birthdate).slice(0, 10) : "" }))} onSaved={reload}
          hint="Siblings, children, and anyone else you want on file. Tick Dependent for qualified dependents (health cards, benefits)." blank={{ relation: "SIBLING", name: "", birthdate: "", occupation: "", contact_no: "", is_dependent: false }}
          cols={[{ key: "relation", label: "Relation", type: "select", options: RELATION, width: "9rem" }, { key: "name", label: "Full name" }, { key: "birthdate", label: "Birthdate", type: "date", width: "10rem" }, { key: "occupation", label: "Occupation" }, { key: "contact_no", label: "Contact no." }, { key: "is_dependent", label: "Dependent", type: "check", width: "5rem" }]} />}

        {tab === "Government IDs" && <>
          <Grid>
            {T("tin", "TIN", { hint: `9 or 12 digits${f.tin ? ` · ${fmtTin(f.tin.replace(/\D/g, ""))}` : ""}`, onChange: digitsOnly("tin"), ph: "000-000-000-000", inputMode: "numeric" })}
            {T("sssNo", "SSS number", { hint: `10 digits${f.sssNo ? ` · ${fmtSss(f.sssNo.replace(/\D/g, ""))}` : ""}`, onChange: digitsOnly("sssNo"), ph: "00-0000000-0", inputMode: "numeric" })}
            {T("philhealthNo", "PhilHealth number", { hint: `12 digits${f.philhealthNo ? ` · ${fmtPhilhealth(f.philhealthNo.replace(/\D/g, ""))}` : ""}`, onChange: digitsOnly("philhealthNo"), ph: "00-000000000-0", inputMode: "numeric" })}
            {T("pagibigNo", "Pag-IBIG (HDMF) number", { hint: `12 digits${f.pagibigNo ? ` · ${fmtPagibig(f.pagibigNo.replace(/\D/g, ""))}` : ""}`, onChange: digitsOnly("pagibigNo"), ph: "0000-0000-0000", inputMode: "numeric" })}
            {T("umidNo", "UMID / CRN", { hint: "12 digits, optional", onChange: digitsOnly("umidNo"), inputMode: "numeric" })}
          </Grid>
          <p className="mt-4 text-sm text-ink-soft">Dashes are optional. Numbers are stored without them and no two employees can share the same one.</p>
        </>}

        {tab === "Employment" && <>
          <Sub>Job</Sub>
          <Grid>
            {S("departmentId", "Department", lookup(depts.data?.items), "No department")}{S("positionId", "Position", lookup(positions.data?.items), "No position")}{S("branchId", "Branch / work location", lookup(branches.data?.items), "No branch")}
            <Field label="Immediate supervisor"><Select disabled={!canEdit} value={f.supervisorId} onChange={set("supervisorId")}><option value="">None</option>{people.data?.items.filter((p) => p.id !== id).map((p) => <option key={p.id} value={p.id}>{p.full_name}</option>)}</Select></Field>
          </Grid>
          <p className="mt-2 text-sm text-ink-soft">Departments, positions and branches are kept under HR → Configuration.</p>
          <Sub>Status</Sub>
          <Grid>{S("employmentStatus", "Employment type", EMPLOYMENT)}{T("dateHired", "Date hired *", { type: "date" })}{T("regularizationDate", "Date regularized", { type: "date", hint: "Probationary staff are due six months after hire" })}</Grid>
          {e && <p className="mt-4 text-sm text-ink-soft">Length of service: {serviceText(e.date_hired, e.separation_date)}</p>}
          <Sub>Work schedule</Sub>
          <Grid>{T("shiftStart", "Shift starts", { type: "time" })}{T("shiftEnd", "Shift ends", { type: "time" })}{T("breakMinutes", "Unpaid break (minutes)", { onChange: num("breakMinutes"), inputMode: "numeric" })}</Grid>
          <p className="mt-2 text-sm text-ink-soft">Used to work out late and undertime in Attendance.</p>
          {e && <><Sub>Time clock</Sub><PinPanel e={e} canEdit={canEdit} onChanged={reload} /></>}
          <Sub>Notes</Sub>
          <Field label="Remarks"><textarea disabled={!canEdit} rows={3} className="w-full rounded-lg border border-line px-3 py-2 text-sm" value={f.notes} onChange={set("notes")} /></Field>
        </>}

        {tab === "Compensation" && <div className="grid gap-8 lg:grid-cols-[1fr_22rem]">
          <div>
            <Sub>Pay rate</Sub>
            <p className="mb-3 text-sm text-ink-soft">Late and undertime are deducted at the daily rate ÷ hours per day ÷ 60 for every minute. Overtime hours are typed in on the Attendance daily sheet. Monthly salary and daily rate are converted from one another using the working days per year.</p>
            <Grid>
              {S("payType", "Earning type", { MONTHLY: "Monthly salary", DAILY: "Daily rate / minimum wage", HOURLY: "Hourly rate" })}
              {T("basicRate", `${f.payType === "MONTHLY" ? "Monthly salary" : f.payType === "DAILY" ? "Daily rate" : "Hourly rate"} (₱) *`, { onChange: num("basicRate"), inputMode: "decimal",
                hint: f.payType === "MONTHLY" ? "Fixed monthly pay. A present day always counts as a full day." : f.payType === "DAILY" ? "Paid for each day present. Hours worked, more or less than 8, never change a present day: it is always one full day." : "Paid per hour for a full day (hours per day) when present." })}
              {f.payType === "DAILY" && canEdit && minWage.data?.daily ? (
                <div className="flex items-end"><Button type="button" variant="ghost" onClick={() => setF({ ...f, basicRate: String(minWage.data!.daily), minimumWageEarner: true })}>Use minimum wage (₱{minWage.data.daily}/day)</Button></div>) : null}
              {T("allowanceMonthly", "Monthly allowance (₱)", { onChange: num("allowanceMonthly"), inputMode: "decimal", hint: "Fixed, non-taxable allowance" })}
              {T("hoursPerDay", "Hours per day", { onChange: num("hoursPerDay"), inputMode: "decimal" })}
              <Field label="Working days per year" hint="313 = 6 days a week, 261 = 5 days, 365 = every day"><Select disabled={!canEdit} value={f.daysPerYear} onChange={set("daysPerYear")}><option value="313">313 (6-day week)</option><option value="261">261 (5-day week)</option><option value="365">365 (every day)</option></Select></Field>
              {id && canEdit && T("rateReason", "Reason for a rate change", { hint: "Recorded in the pay history if the rate changes", ph: "Promotion, wage order…" })}
            </Grid>
            <Sub>How they are paid</Sub>
            <Grid>{S("payFrequency", "Pay frequency", { SEMI_MONTHLY: "Twice a month (15th / 30th)", MONTHLY: "Monthly", WEEKLY: "Weekly" })}{S("payMethod", "Pay method", { CASH: "Cash", BANK: "Bank transfer", CHEQUE: "Cheque" })}
              {f.payMethod === "BANK" && <>{T("bankName", "Bank")}{T("bankAccountNo", "Account number")}</>}</Grid>
            <Sub>Deductions that apply</Sub>
            <div className="flex flex-wrap gap-x-6 gap-y-2">{Chk("deductSss", "SSS")}{Chk("deductPhilhealth", "PhilHealth")}{Chk("deductPagibig", "Pag-IBIG")}{Chk("minimumWageEarner", "Minimum wage earner (no withholding tax)")}</div>
            <Sub>Type the amounts yourself (optional)</Sub>
            <p className="-mt-1 mb-2 text-xs text-ink-soft">Monthly amounts. Leave a box blank to work it out from the SSS, PhilHealth, Pag-IBIG and tax tables. Type 0 for no deduction. A typed amount is used even if the box above is unticked, and payslips split it across the cut-offs.</p>
            <Grid>{T("sssAmount", "SSS per month (₱)", { inputMode: "decimal", ph: "auto" })}{T("philhealthAmount", "PhilHealth per month (₱)", { inputMode: "decimal", ph: "auto" })}{T("pagibigAmount", "Pag-IBIG per month (₱)", { inputMode: "decimal", ph: "auto" })}{T("taxAmount", "Withholding tax per month (₱)", { inputMode: "decimal", ph: "auto" })}</Grid>
            {data && data.rateHistory.length > 0 && <>
              <Sub>Pay history</Sub>
              <table className="w-full text-sm"><thead><tr><th className="th">Effective</th><th className="th">Rate</th><th className="th text-right">Monthly</th><th className="th">Reason</th><th className="th">By</th></tr></thead>
                <tbody className="divide-y divide-line">{data.rateHistory.map((h) => <tr key={h.id}><td className="td">{day(h.effective_date)}</td><td className="td">{peso(h.basic_rate)} {String(h.pay_type).toLowerCase()}</td><td className="td text-right tabular-nums">{peso(h.monthly)}</td><td className="td">{h.reason ?? "—"}</td><td className="td">{h.changed_by_name ?? "—"}</td></tr>)}</tbody></table></>}
          </div>
          <aside aria-label="Computed pay" className="space-y-4">
            <div className="rounded-xl border border-line bg-paper/60 p-4">
              <h3 className="text-sm font-bold uppercase tracking-wide text-ink-soft">Computed rates</h3>
              {rate ? <dl className="mt-2 space-y-1 text-sm">{([["Monthly", rate.monthly], ["Half month (per cut-off)", rate.semiMonthly], ["Daily", rate.daily], ["Hourly", rate.hourly], ["Annual", rate.annual]] as [string, number][]).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-ink-soft">{k}</dt><dd className="font-bold tabular-nums">{peso(v)}</dd></div>)}</dl> : <p className="mt-2 text-sm text-ink-soft">Enter a rate.</p>}
            </div>
            {est && <div className="rounded-xl border border-line p-4">
              <h3 className="text-sm font-bold uppercase tracking-wide text-ink-soft">Monthly estimate</h3>
              <dl className="mt-2 space-y-1 text-sm">{([["Basic + allowance", est.grossMonthly], ["SSS (employee)", -est.sss.employee], ["PhilHealth (employee)", -est.philhealth.employee], ["Pag-IBIG (employee)", -est.pagibig.employee], ["Withholding tax", -est.withholdingTax]] as [string, number][]).map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-ink-soft">{k}</dt><dd className="tabular-nums">{v < 0 ? `−${peso(-v)}` : peso(v)}</dd></div>)}
                <div className="flex justify-between border-t border-line pt-1 font-bold"><dt>Take-home per month</dt><dd className="tabular-nums">{peso(est.netMonthly)}</dd></div>
                <div className="flex justify-between font-bold"><dt>Per cut-off (half)</dt><dd className="tabular-nums">{peso(est.netPerCutoff)}</dd></div></dl>
              <p className="mt-3 text-xs text-ink-soft">Employer share: SSS {peso(est.sss.employer)}, PhilHealth {peso(est.philhealth.employer)}, Pag-IBIG {peso(est.pagibig.employer)}. An estimate only: it uses current agency tables and the TRAIN tax schedule, and ignores overtime, absences, loans and 13th month. Check it against the official tables before relying on it.</p>
            </div>}
          </aside>
        </div>}

        {tab === "Education & work" && lists && <div className="space-y-8">
          <div><Sub>Education</Sub><ListEditor id={id!} path="education" canEdit={canEdit} rows={lists.education.map((r) => ({ ...r, year_graduated: s(r.year_graduated) }))} onSaved={reload} blank={{ level: "COLLEGE", school: "", course: "", year_graduated: "", honors: "" }}
            cols={[{ key: "level", label: "Level", type: "select", options: EDU_LEVEL, width: "9rem" }, { key: "school", label: "School" }, { key: "course", label: "Course / strand" }, { key: "year_graduated", label: "Year", type: "number", width: "6rem" }, { key: "honors", label: "Honors" }]} /></div>
          <div><Sub>Previous employment</Sub><ListEditor id={id!} path="work" canEdit={canEdit} rows={lists.work.map((r) => ({ ...r, date_from: r.date_from ? String(r.date_from).slice(0, 10) : "", date_to: r.date_to ? String(r.date_to).slice(0, 10) : "" }))} onSaved={reload}
            blank={{ company: "", position: "", date_from: "", date_to: "", reason_leaving: "" }}
            cols={[{ key: "company", label: "Company" }, { key: "position", label: "Position" }, { key: "date_from", label: "From", type: "date", width: "10rem" }, { key: "date_to", label: "To", type: "date", width: "10rem" }, { key: "reason_leaving", label: "Reason for leaving" }]} /></div>
        </div>}

        {tab === "201 documents" && lists && <ListEditor id={id!} path="documents" canEdit={canEdit} onSaved={reload} hint="The requirements on file. Pick from the usual list or type your own; mark each as submitted and note expiry for clearances and medicals."
          rows={lists.documents.map((r) => ({ ...r, date_submitted: r.date_submitted ? String(r.date_submitted).slice(0, 10) : "", expiry_date: r.expiry_date ? String(r.expiry_date).slice(0, 10) : "" }))}
          blank={{ doc_type: "", status: "PENDING", date_submitted: "", expiry_date: "", remarks: "" }}
          cols={[{ key: "doc_type", label: "Document", list: DOC_TYPES }, { key: "status", label: "Status", type: "select", options: { PENDING: "Pending", SUBMITTED: "Submitted" }, width: "9rem" }, { key: "date_submitted", label: "Submitted", type: "date", width: "10rem" }, { key: "expiry_date", label: "Expires", type: "date", width: "10rem" }, { key: "remarks", label: "Remarks" }]} />}
      </div>

      {leaving && <Modal title="Separate employee" onClose={() => setLeaving(false)}>
        <form onSubmit={separate} className="space-y-4">
          <Field label="Reason type"><Select name="status" defaultValue="RESIGNED">{Object.entries(SEPARATION).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select></Field>
          <Field label="Last day of work"><Input name="date" type="date" required /></Field>
          <Field label="Remarks"><Input name="reason" maxLength={300} /></Field>
          <div className="flex justify-end gap-2"><Button type="button" variant="ghost" onClick={() => setLeaving(false)}>Cancel</Button><Button type="submit" variant="danger">Separate</Button></div>
        </form></Modal>}
    </>
  );
}

/** HR sets or resets the 6-digit PIN an employee uses on the time clock phone. The PIN is shown once. */
function PinPanel({ e, canEdit, onChanged }: { e: Employee; canEdit: boolean; onChanged: () => void }) {
  const confirm = useConfirm();
  const company = useCompany();
  const [shown, setShown] = useState<string | null>(null); const [err, setErr] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  async function generate() {
    if (e.has_pin && !(await confirm({ title: "Reset the PIN?", message: `${e.first_name} will have to use the new PIN. The old one stops working now.`, confirmLabel: "Reset PIN" }))) return;
    setBusy(true); setErr(null);
    try { const r = await api<{ pin: string }>(`/hr/employees/${e.id}/pin`, { method: "PUT", body: {} }); setShown(r.pin); onChanged(); } catch (x) { setErr((x as ApiError).message); }
    setBusy(false);
  }
  async function remove() {
    if (!(await confirm({ title: "Remove the PIN?", message: "They won't be able to time in or out until a new PIN is set.", confirmLabel: "Remove" }))) return;
    try { await api(`/hr/employees/${e.id}/pin`, { method: "DELETE" }); onChanged(); } catch (x) { setErr((x as ApiError).message); }
  }
  const slip = () => printSheet({ company, title: "Time clock PIN", subtitle: e.employee_no, meta: [["Employee", e.full_name], ["Employee app login", e.email ?? "Add a work email to the profile"], ["PIN", shown ?? ""]], head: [], rows: [], footer: "Keep this PIN private. Use it on the time clock phone to time in and out. Do not share it with anyone." });
  return (
    <div className="rounded-lg border border-line p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><div className="font-bold">Time clock PIN</div><div className="text-sm text-ink-soft">{e.has_pin ? `Set ${e.pin_set_at ? day(e.pin_set_at.slice(0, 10)) : ""}. Used on the time clock phone with a photo.` : "No PIN yet. This employee can't use the time clock or the employee app."}</div></div>
        {canEdit && e.status === "ACTIVE" && <div className="flex gap-2"><Button variant="ghost" onClick={generate} loading={busy}>{e.has_pin ? "Reset PIN" : "Create PIN"}</Button>{e.has_pin && <Button variant="ghost" onClick={remove}>Remove</Button>}</div>}
      </div>
      {err && <div className="mt-3"><ErrorNote message={err} /></div>}
      {shown && <div className="mt-4 rounded-lg bg-teal-50 p-4 text-center"><div className="text-sm text-teal-800">New PIN for {e.first_name}. It is shown only now.</div><div className="my-2 font-mono text-4xl font-bold tracking-[0.3em] text-teal-900">{shown}</div>
        <div className="flex justify-center gap-2"><Button variant="ghost" onClick={slip}><Printer className="h-4 w-4" />Print slip</Button><Button variant="ghost" onClick={() => setShown(null)}>Done</Button></div></div>}
    </div>
  );
}

function serviceText(from: string, to: string | null) {
  const a = new Date(`${from}T00:00:00`), b = to ? new Date(`${to}T00:00:00`) : new Date();
  let m = (b.getFullYear() - a.getFullYear()) * 12 + b.getMonth() - a.getMonth(); if (b.getDate() < a.getDate()) m--;
  if (m < 0) return "not started yet";
  const y = Math.floor(m / 12), r = m % 12;
  return [y && `${y} year${y > 1 ? "s" : ""}`, r && `${r} month${r > 1 ? "s" : ""}`].filter(Boolean).join(" ") || "less than a month";
}
