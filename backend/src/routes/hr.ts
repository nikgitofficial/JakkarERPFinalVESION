import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";
import { payrollEstimate, rates } from "../services/compensation";
import { phToday } from "../services/ledger";
import type { PoolClient } from "pg";
import { freshPin, hashKey, hashPin, newDeviceKey, PIN_RE } from "../services/timeclock";
import { readPhoto } from "../services/photoStore";

/** HR: the employee master file (201 file). Pay and government numbers are sensitive, so only HR and management can open it. */
export const hrRouter = Router();
uuidParams(hrRouter, "id");
hrRouter.use(requireAuth, requireRole("hr", "management"));
const write = requireRole("hr");

const opt = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const optId = z.string().uuid().nullish().or(z.literal("")).transform((v) => v || null);
const optDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date").nullish().or(z.literal("")).transform((v) => v || null);
const reqDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use a valid date");
const money = z.coerce.number().min(0).max(100_000_000);
/** Optional amount: blank or null = not set. */
const optMoney = z.union([z.null(), z.literal(""), z.undefined(), money]).transform((v) => (v === "" || v == null ? null : v));
/** Government numbers: keep digits only and check the length, so "123-456-789-000" and "123456789000" are the same number. */
const govId = (label: string, lens: number[]) => z.string().trim().nullish().transform((v) => (v ? v.replace(/\D/g, "") : null))
  .refine((v) => v === null || lens.includes(v.length), `${label} must have ${lens.join(" or ")} digits`);

const body = z.object({
  lastName: z.string().trim().min(1, "Required").max(60), firstName: z.string().trim().min(1, "Required").max(60), middleName: opt(60), suffix: opt(10),
  birthdate: reqDate, birthplace: opt(120), sex: z.enum(["MALE", "FEMALE"]), civilStatus: z.enum(["SINGLE", "MARRIED", "WIDOWED", "SEPARATED", "ANNULLED"]).default("SINGLE"),
  citizenship: z.string().trim().max(40).default("Filipino"), religion: opt(40), bloodType: opt(5),
  mobileNo: opt(30), email: z.string().trim().email("Enter a valid email").max(120).nullish().or(z.literal("")).transform((v) => v || null),
  address: opt(200), city: opt(80), province: opt(80), zip: opt(10), permanentAddress: opt(250),
  fatherName: opt(100), motherMaidenName: opt(100), spouseName: opt(100), spouseOccupation: opt(80),
  emergencyName: opt(100), emergencyRelation: opt(40), emergencyPhone: opt(30), emergencyAddress: opt(200),
  tin: govId("TIN", [9, 12]), sssNo: govId("SSS number", [10]), philhealthNo: govId("PhilHealth number", [12]), pagibigNo: govId("Pag-IBIG number", [12]), umidNo: govId("UMID", [12]),
  departmentId: optId, positionId: optId, branchId: optId, supervisorId: optId,
  employmentStatus: z.enum(["PROBATIONARY", "REGULAR", "CONTRACTUAL", "PROJECT", "SEASONAL", "CASUAL", "PART_TIME"]).default("PROBATIONARY"),
  dateHired: reqDate, regularizationDate: optDate,
  payType: z.enum(["MONTHLY", "DAILY", "HOURLY"]).default("MONTHLY"), basicRate: money,
  hoursPerDay: z.coerce.number().gt(0).max(24).default(8), daysPerYear: z.coerce.number().refine((n) => [261, 313, 365].includes(n), "Use 261, 313 or 365").default(313),
  allowanceMonthly: money.default(0),
  payFrequency: z.enum(["SEMI_MONTHLY", "MONTHLY", "WEEKLY"]).default("SEMI_MONTHLY"), payMethod: z.enum(["CASH", "BANK", "CHEQUE"]).default("CASH"),
  bankName: opt(80), bankAccountNo: opt(40),
  deductSss: z.boolean().default(true), deductPhilhealth: z.boolean().default(true), deductPagibig: z.boolean().default(true), minimumWageEarner: z.boolean().default(false),
  sssAmount: optMoney, philhealthAmount: optMoney, pagibigAmount: optMoney, taxAmount: optMoney,
  shiftStart: z.string().regex(/^\d{2}:\d{2}/).default("08:00"), shiftEnd: z.string().regex(/^\d{2}:\d{2}/).default("17:00"), breakMinutes: z.coerce.number().int().min(0).max(240).default(60),
  notes: opt(500), rateReason: opt(120),
}).superRefine((b, ctx) => {
  const today = new Date().toISOString().slice(0, 10);
  const fifteen = new Date(); fifteen.setFullYear(fifteen.getFullYear() - 15);
  if (b.birthdate > fifteen.toISOString().slice(0, 10)) ctx.addIssue({ code: "custom", path: ["birthdate"], message: "An employee must be at least 15 years old" });
  if (b.dateHired < b.birthdate) ctx.addIssue({ code: "custom", path: ["dateHired"], message: "Hire date is before the birthdate" });
  if (b.dateHired > `${Number(today.slice(0, 4)) + 1}-12-31`) ctx.addIssue({ code: "custom", path: ["dateHired"], message: "Hire date is too far ahead" });
});
type Body = z.infer<typeof body>;

const COLS: [string, keyof Body][] = [
  ["last_name", "lastName"], ["first_name", "firstName"], ["middle_name", "middleName"], ["suffix", "suffix"], ["birthdate", "birthdate"], ["birthplace", "birthplace"], ["sex", "sex"],
  ["civil_status", "civilStatus"], ["citizenship", "citizenship"], ["religion", "religion"], ["blood_type", "bloodType"], ["mobile_no", "mobileNo"], ["email", "email"],
  ["address", "address"], ["city", "city"], ["province", "province"], ["zip", "zip"], ["permanent_address", "permanentAddress"],
  ["father_name", "fatherName"], ["mother_maiden_name", "motherMaidenName"], ["spouse_name", "spouseName"], ["spouse_occupation", "spouseOccupation"],
  ["emergency_name", "emergencyName"], ["emergency_relation", "emergencyRelation"], ["emergency_phone", "emergencyPhone"], ["emergency_address", "emergencyAddress"],
  ["tin", "tin"], ["sss_no", "sssNo"], ["philhealth_no", "philhealthNo"], ["pagibig_no", "pagibigNo"], ["umid_no", "umidNo"],
  ["department_id", "departmentId"], ["position_id", "positionId"], ["branch_id", "branchId"], ["supervisor_id", "supervisorId"],
  ["employment_status", "employmentStatus"], ["date_hired", "dateHired"], ["regularization_date", "regularizationDate"],
  ["pay_type", "payType"], ["basic_rate", "basicRate"], ["hours_per_day", "hoursPerDay"], ["days_per_year", "daysPerYear"], ["allowance_monthly", "allowanceMonthly"],
  ["pay_frequency", "payFrequency"], ["pay_method", "payMethod"], ["bank_name", "bankName"], ["bank_account_no", "bankAccountNo"],
  ["deduct_sss", "deductSss"], ["deduct_philhealth", "deductPhilhealth"], ["deduct_pagibig", "deductPagibig"], ["minimum_wage_earner", "minimumWageEarner"], ["sss_amount", "sssAmount"], ["philhealth_amount", "philhealthAmount"], ["pagibig_amount", "pagibigAmount"], ["tax_amount", "taxAmount"], ["shift_start", "shiftStart"], ["shift_end", "shiftEnd"], ["break_minutes", "breakMinutes"], ["notes", "notes"],
];

const dupMsg = (e: any) => {
  if (e?.code === "23505") {
    const what = /tin/.test(e.constraint) ? "TIN" : /sss/.test(e.constraint) ? "SSS number" : /philhealth/.test(e.constraint) ? "PhilHealth number" : /pagibig/.test(e.constraint) ? "Pag-IBIG number" : "value";
    throw new AppError(409, `That ${what} already belongs to another employee`);
  }
  throw e;
};

async function checkRefs(c: PoolClient, b: Body, selfId?: string) {
  const refs: [string | null, string, string][] = [[b.departmentId, "department", "Department"], [b.positionId, "position", "Position"], [b.branchId, "branches", "Branch"]];
  for (const [id, kind, label] of refs) if (id) {
    const { rows } = await c.query("select 1 from setup_items where id = $1 and kind = $2 and is_active", [id, kind]);
    if (!rows.length) throw new AppError(400, `${label} not found`);
  }
  if (b.supervisorId) {
    if (b.supervisorId === selfId) throw new AppError(400, "An employee cannot supervise themselves");
    const { rows } = await c.query("select 1 from employees where id = $1", [b.supervisorId]);
    if (!rows.length) throw new AppError(400, "Supervisor not found");
  }
}

const calc = (e: any) => rates({ payType: e.pay_type, rate: Number(e.basic_rate), hoursPerDay: Number(e.hours_per_day), daysPerYear: Number(e.days_per_year) });
const LIST_SQL = `select e.*, e.basic_rate::float8 as basic_rate, e.hours_per_day::float8 as hours_per_day, e.allowance_monthly::float8 as allowance_monthly,
    e.sss_amount::float8 as sss_amount, e.philhealth_amount::float8 as philhealth_amount, e.pagibig_amount::float8 as pagibig_amount, e.tax_amount::float8 as tax_amount,
    date_part('year', age(coalesce(e.separation_date, (now() at time zone 'Asia/Manila')::date), e.birthdate))::int as age,
    d.name as department_name, p.name as position_name, br.name as branch_name, s.last_name || ', ' || s.first_name as supervisor_name
  from employees e left join setup_items d on d.id = e.department_id left join setup_items p on p.id = e.position_id
  left join setup_items br on br.id = e.branch_id left join employees s on s.id = e.supervisor_id`;
const shape = ({ pin_hash, ...e }: any) => ({ ...e, has_pin: !!pin_hash, shift_start: e.shift_start && String(e.shift_start).slice(0, 5), shift_end: e.shift_end && String(e.shift_end).slice(0, 5), birthdate: e.birthdate && String(e.birthdate).slice(0, 10), date_hired: String(e.date_hired).slice(0, 10),
  regularization_date: e.regularization_date && String(e.regularization_date).slice(0, 10), separation_date: e.separation_date && String(e.separation_date).slice(0, 10),
  full_name: `${e.last_name}, ${e.first_name}${e.middle_name ? ` ${e.middle_name[0]}.` : ""}${e.suffix ? ` ${e.suffix}` : ""}`, ...(() => { const r = calc(e); return { monthly_salary: r.monthly, semi_monthly_salary: r.semiMonthly, daily_rate: r.daily, hourly_rate: r.hourly }; })() });

hrRouter.get("/employees", wrap(async (req, res) => {
  const q = z.object({ status: z.enum(["ACTIVE", "INACTIVE"]).optional(), departmentId: z.string().uuid().optional(), employmentStatus: z.string().max(20).optional(), q: z.string().trim().max(60).optional() }).parse(req.query);
  const rows = await query(`${LIST_SQL} where ($1::text is null or ($1 = 'ACTIVE' and e.status = 'ACTIVE') or ($1 = 'INACTIVE' and e.status <> 'ACTIVE'))
      and ($2::uuid is null or e.department_id = $2) and ($3::text is null or e.employment_status = $3)
      and ($4::text is null or e.employee_no ilike '%'||$4||'%' or e.last_name ilike '%'||$4||'%' or e.first_name ilike '%'||$4||'%' or e.tin like '%'||regexp_replace($4,'\\D','','g')||'%' and regexp_replace($4,'\\D','','g') <> '')
      order by e.last_name, e.first_name limit 500`, [q.status ?? null, q.departmentId ?? null, q.employmentStatus ?? null, q.q || null]);
  res.json({ items: rows.map(shape) });
}));

hrRouter.get("/summary", wrap(async (_req, res) => {
  const rows = await query(`${LIST_SQL} where e.status = 'ACTIVE'`);
  const today = await phToday({ query: (t: string, p?: any[]) => query(t, p).then((r) => ({ rows: r })) } as any);
  const t = new Date(`${today}T00:00:00Z`);
  const daysUntil = (d: string) => { const x = new Date(`${d}T00:00:00Z`); let n = new Date(Date.UTC(t.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate())); if (n < t) n = new Date(Date.UTC(t.getUTCFullYear() + 1, x.getUTCMonth(), x.getUTCDate())); return Math.round((n.getTime() - t.getTime()) / 86400000); };
  const emps = rows.map(shape);
  const count = (key: string) => Object.entries(emps.reduce((m: Record<string, number>, e: any) => { const k = e[key] ?? "Unassigned"; m[k] = (m[k] ?? 0) + 1; return m; }, {})).map(([name, n]) => ({ name, n })).sort((a, b) => b.n - a.n);
  const sixMonths = (d: string) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCMonth(x.getUTCMonth() + 6); return x.toISOString().slice(0, 10); };
  const [{ n: separated }] = await query("select count(*)::int as n from employees where status <> 'ACTIVE'");
  res.json({
    headcount: emps.length, separated, byDepartment: count("department_name"), byStatus: count("employment_status"),
    monthlyPayroll: Math.round(emps.reduce((s: number, e: any) => s + e.monthly_salary, 0) * 100) / 100,
    birthdays: emps.map((e: any) => ({ id: e.id, name: e.full_name, date: e.birthdate, in_days: daysUntil(e.birthdate) })).filter((x: any) => x.in_days <= 30).sort((a: any, b: any) => a.in_days - b.in_days),
    dueRegularization: emps.filter((e: any) => e.employment_status === "PROBATIONARY").map((e: any) => ({ id: e.id, name: e.full_name, due: e.regularization_date ?? sixMonths(e.date_hired) }))
      .filter((x: any) => x.due <= new Date(t.getTime() + 30 * 86400000).toISOString().slice(0, 10)).sort((a: any, b: any) => a.due.localeCompare(b.due)),
    newHires: emps.filter((e: any) => e.date_hired >= new Date(t.getTime() - 30 * 86400000).toISOString().slice(0, 10)).map((e: any) => ({ id: e.id, name: e.full_name, date: e.date_hired })),
    missingIds: emps.filter((e: any) => !e.tin || !e.sss_no || !e.philhealth_no || !e.pagibig_no).map((e: any) => ({ id: e.id, name: e.full_name, missing: [!e.tin && "TIN", !e.sss_no && "SSS", !e.philhealth_no && "PhilHealth", !e.pagibig_no && "Pag-IBIG"].filter(Boolean) })),
  });
}));

/** Live pay figures for the form, before anything is saved. */
hrRouter.post("/estimate", wrap(async (req, res) => {
  const b = z.object({ payType: z.enum(["MONTHLY", "DAILY", "HOURLY"]), basicRate: money, hoursPerDay: z.coerce.number().gt(0).max(24), daysPerYear: z.coerce.number().refine((n) => [261, 313, 365].includes(n)),
    allowanceMonthly: money.default(0), deductSss: z.boolean().default(true), deductPhilhealth: z.boolean().default(true), deductPagibig: z.boolean().default(true), minimumWageEarner: z.boolean().default(false),
    sssAmount: optMoney, philhealthAmount: optMoney, pagibigAmount: optMoney, taxAmount: optMoney }).parse(req.body);
  const r = rates({ payType: b.payType, rate: b.basicRate, hoursPerDay: b.hoursPerDay, daysPerYear: b.daysPerYear });
  res.json({ rates: r, estimate: payrollEstimate({ monthly: r.monthly, allowance: b.allowanceMonthly, sss: b.deductSss, philhealth: b.deductPhilhealth, pagibig: b.deductPagibig, minimumWage: b.minimumWageEarner,
    manual: { sss: b.sssAmount, philhealth: b.philhealthAmount, pagibig: b.pagibigAmount, tax: b.taxAmount } }) });
}));

hrRouter.get("/employees/:id", wrap(async (req, res) => {
  const [e] = await query(`${LIST_SQL} where e.id = $1`, [req.params.id]);
  if (!e) throw new AppError(404, "Employee not found");
  const [family, education, work, documents, history] = await Promise.all([
    query("select * from employee_family where employee_id = $1 order by relation, birthdate nulls last, name", [e.id]),
    query("select * from employee_education where employee_id = $1 order by year_graduated nulls last", [e.id]),
    query("select * from employee_work_history where employee_id = $1 order by date_from desc nulls last", [e.id]),
    query("select * from employee_documents where employee_id = $1 order by doc_type", [e.id]),
    query(`select h.id, h.effective_date::text as effective_date, h.pay_type, h.basic_rate::float8 as basic_rate, h.monthly::float8 as monthly, h.reason, u.name as changed_by_name
             from employee_rate_history h left join users u on u.id = h.changed_by where h.employee_id = $1 order by h.effective_date desc, h.created_at desc`, [e.id]),
  ]);
  const s = shape(e);
  const est = payrollEstimate({ monthly: s.monthly_salary, allowance: e.allowance_monthly, sss: e.deduct_sss, philhealth: e.deduct_philhealth, pagibig: e.deduct_pagibig, minimumWage: e.minimum_wage_earner,
    manual: { sss: e.sss_amount, philhealth: e.philhealth_amount, pagibig: e.pagibig_amount, tax: e.tax_amount } });
  res.json({ employee: s, family, education, work, documents, rateHistory: history, estimate: est });
}));

async function saveRate(c: PoolClient, empId: string, b: Body, userId: string, today: string, reason: string | null) {
  const r = rates({ payType: b.payType, rate: b.basicRate, hoursPerDay: b.hoursPerDay, daysPerYear: b.daysPerYear });
  await c.query("insert into employee_rate_history (employee_id, effective_date, pay_type, basic_rate, monthly, reason, changed_by) values ($1,$2,$3,$4,$5,$6,$7)",
    [empId, today, b.payType, b.basicRate, r.monthly, reason, userId]);
}

// ---- Minimum wage ----------------------------------------------------------------
hrRouter.get("/minimum-wage", wrap(async (_req, res) => {
  const [r] = await query("select minimum_daily_wage::float8 as daily from company_settings where id = 1");
  const [n] = await query("select count(*)::int as n from employees where status = 'ACTIVE' and minimum_wage_earner and pay_type = 'DAILY'");
  res.json({ daily: r?.daily ?? null, minimumWageEmployees: n.n });
}));
hrRouter.put("/minimum-wage", write, wrap(async (req, res) => {
  const b = z.object({ daily: z.coerce.number().gt(0).max(100000), applyToEmployees: z.boolean().default(false) }).parse(req.body);
  const out = await withTx(async (c) => {
    await c.query("update company_settings set minimum_daily_wage = $1 where id = 1", [b.daily]);
    let updated = 0;
    if (b.applyToEmployees) {
      const { rows } = await c.query("select id, hours_per_day::float8 as hpd, days_per_year, basic_rate::float8 as rate from employees where status = 'ACTIVE' and minimum_wage_earner and pay_type = 'DAILY' and basic_rate <> $1 for update", [b.daily]);
      const today = await phToday(c);
      for (const e of rows) {
        const r = rates({ payType: "DAILY", rate: b.daily, hoursPerDay: e.hpd, daysPerYear: e.days_per_year });
        await c.query("update employees set basic_rate = $2, updated_at = now() where id = $1", [e.id, b.daily]);
        await c.query("insert into employee_rate_history (employee_id, effective_date, pay_type, basic_rate, monthly, reason, changed_by) values ($1,$2,'DAILY',$3,$4,$5,$6)", [e.id, today, b.daily, r.monthly, "New minimum wage", req.user!.id]);
        updated++;
      }
    }
    await audit(c, { user: req.user!, action: "minwage.set", entityType: "company_settings", summary: `Minimum daily wage set to ₱${b.daily}${b.applyToEmployees ? `; ${updated} minimum-wage employee(s) updated` : ""}` });
    return { daily: b.daily, updated };
  });
  res.json(out);
}));

hrRouter.post("/employees", write, wrap(async (req, res) => {
  const b = body.parse(req.body);
  const out = await withTx(async (c) => {
    await checkRefs(c, b);
    const { rows: [e] } = await c.query(
      `insert into employees (${COLS.map(([c]) => c).join(",")}, created_by) values (${COLS.map((_, i) => `$${i + 1}`).join(",")}, $${COLS.length + 1}) returning id, employee_no`,
      [...COLS.map(([, k]) => b[k]), req.user!.id]).catch(dupMsg);
    await saveRate(c, e.id, b, req.user!.id, b.dateHired, "Starting rate");
    await audit(c, { user: req.user!, action: "employee.create", entityType: "employee", entityId: e.id, summary: `${e.employee_no} ${b.lastName}, ${b.firstName} hired` });
    return e;
  });
  res.status(201).json(out);
}));

hrRouter.patch("/employees/:id", write, wrap(async (req, res) => {
  const b = body.parse(req.body);
  const out = await withTx(async (c) => {
    const { rows: [cur] } = await c.query("select * from employees where id = $1 for update", [req.params.id]);
    if (!cur) throw new AppError(404, "Employee not found");
    await checkRefs(c, b, cur.id);
    const { rows: [e] } = await c.query(
      `update employees set ${COLS.map(([col], i) => `${col} = $${i + 2}`).join(", ")}, updated_at = now() where id = $1 returning id, employee_no`,
      [cur.id, ...COLS.map(([, k]) => b[k])]).catch(dupMsg);
    if (cur.pay_type !== b.payType || Number(cur.basic_rate) !== b.basicRate || Number(cur.hours_per_day) !== b.hoursPerDay || cur.days_per_year !== b.daysPerYear) {
      await saveRate(c, cur.id, b, req.user!.id, await phToday(c), b.rateReason);
    }
    await audit(c, { user: req.user!, action: "employee.update", entityType: "employee", entityId: e.id, summary: `${e.employee_no} updated` });
    return e;
  });
  res.json(out);
}));

hrRouter.post("/employees/:id/separate", write, wrap(async (req, res) => {
  const b = z.object({ status: z.enum(["RESIGNED", "TERMINATED", "RETIRED", "END_OF_CONTRACT"]), separationDate: reqDate, reason: opt(300) }).parse(req.body);
  await withTx(async (c) => {
    const { rows: [e] } = await c.query("select employee_no, date_hired::text as date_hired, status from employees where id = $1 for update", [req.params.id]);
    if (!e) throw new AppError(404, "Employee not found");
    if (e.status !== "ACTIVE") throw new AppError(409, "This employee is already separated");
    if (b.separationDate < e.date_hired) throw new AppError(400, "Separation date is before the hire date");
    await c.query("update employees set status = $2, separation_date = $3, separation_reason = $4, updated_at = now() where id = $1", [req.params.id, b.status, b.separationDate, b.reason]);
    await audit(c, { user: req.user!, action: "employee.separate", entityType: "employee", entityId: req.params.id, summary: `${e.employee_no} ${b.status.toLowerCase()} on ${b.separationDate}` });
  });
  res.json({ ok: true });
}));

hrRouter.post("/employees/:id/reinstate", write, wrap(async (req, res) => {
  const [e] = await query("update employees set status = 'ACTIVE', separation_date = null, separation_reason = null, updated_at = now() where id = $1 and status <> 'ACTIVE' returning id, employee_no", [req.params.id]);
  if (!e) throw new AppError(409, "Only a separated employee can be reinstated");
  await audit({ query: (t, p) => query(t, p).then((r) => ({ rows: r })) }, { user: req.user!, action: "employee.reinstate", entityType: "employee", entityId: e.id, summary: `${e.employee_no} reinstated` });
  res.json({ ok: true });
}));

// ---- Lists under an employee. Each PUT replaces the whole list, so the screen edits it as a table and saves once.
const lists = {
  family: { table: "employee_family", cols: ["relation", "name", "birthdate", "occupation", "contact_no", "is_dependent"],
    schema: z.object({ relation: z.enum(["SIBLING", "CHILD", "SPOUSE", "PARENT", "OTHER"]), name: z.string().trim().min(1).max(100), birthdate: optDate, occupation: opt(80), contactNo: opt(30), isDependent: z.boolean().default(false) }) },
  education: { table: "employee_education", cols: ["level", "school", "course", "year_graduated", "honors"],
    schema: z.object({ level: z.enum(["ELEMENTARY", "HIGH_SCHOOL", "SENIOR_HIGH", "VOCATIONAL", "COLLEGE", "MASTERS", "DOCTORATE"]), school: z.string().trim().min(1).max(120), course: opt(120),
      yearGraduated: z.coerce.number().int().min(1940).max(2100).nullish().or(z.literal("")).transform((v) => v || null), honors: opt(60) }) },
  work: { table: "employee_work_history", cols: ["company", "position", "date_from", "date_to", "reason_leaving"],
    schema: z.object({ company: z.string().trim().min(1).max(120), position: opt(80), dateFrom: optDate, dateTo: optDate, reasonLeaving: opt(120) }) },
  documents: { table: "employee_documents", cols: ["doc_type", "status", "date_submitted", "expiry_date", "remarks"],
    schema: z.object({ docType: z.string().trim().min(1).max(60), status: z.enum(["PENDING", "SUBMITTED"]).default("PENDING"), dateSubmitted: optDate, expiryDate: optDate, remarks: opt(200) }) },
} as const;
const camel = (s: string) => s.replace(/_([a-z])/g, (_, c) => c.toUpperCase());

for (const [name, def] of Object.entries(lists)) {
  hrRouter.put(`/employees/:id/${name}`, write, wrap(async (req, res) => {
    const b = z.object({ items: z.array(def.schema).max(100) }).parse(req.body);
    await withTx(async (c) => {
      const { rows } = await c.query("select 1 from employees where id = $1 for update", [req.params.id]);
      if (!rows.length) throw new AppError(404, "Employee not found");
      await c.query(`delete from ${def.table} where employee_id = $1`, [req.params.id]);
      for (const it of b.items as any[]) {
        await c.query(`insert into ${def.table} (employee_id, ${def.cols.join(",")}) values ($1, ${def.cols.map((_, i) => `$${i + 2}`).join(",")})`, [req.params.id, ...def.cols.map((k) => it[camel(k)])]);
      }
      await audit(c, { user: req.user!, action: `employee.${name}`, entityType: "employee", entityId: req.params.id, summary: `${name} list saved (${b.items.length})` });
    });
    res.json({ ok: true });
  }));
}

// ---- Time clock: PINs, phones and the punch log ------------------------------------------------
hrRouter.put("/employees/:id/pin", write, wrap(async (req, res) => {
  const b = z.object({ pin: z.string().regex(PIN_RE, "The PIN is 6 digits").nullish() }).parse(req.body ?? {});
  const pin = await withTx(async (c) => {
    const { rows: [e] } = await c.query("select employee_no, status from employees where id = $1 for update", [req.params.id]);
    if (!e) throw new AppError(404, "Employee not found");
    if (e.status !== "ACTIVE") throw new AppError(409, "Only active employees can have a PIN");
    const p = b.pin ?? (await freshPin(c));
    await c.query("update employees set pin_hash = $2, pin_set_at = now(), updated_at = now() where id = $1", [req.params.id, hashPin(p)])
      .catch((x: any) => { throw x?.code === "23505" ? new AppError(409, "Another employee already uses that PIN. Pick a different one.") : x; });
    await audit(c, { user: req.user!, action: "employee.pin", entityType: "employee", entityId: req.params.id, summary: `${e.employee_no} time clock PIN ${b.pin ? "set" : "generated"}` });
    return p;
  });
  res.json({ pin });                                   // shown once; only a scrambled copy is kept
}));

hrRouter.delete("/employees/:id/pin", write, wrap(async (req, res) => {
  const [e] = await query("update employees set pin_hash = null, pin_set_at = null, updated_at = now() where id = $1 returning id", [req.params.id]);
  if (!e) throw new AppError(404, "Employee not found");
  res.json({ ok: true });
}));

hrRouter.get("/timeclock/devices", wrap(async (_req, res) => {
  res.json({ items: await query("select d.id, d.name, d.is_active, d.last_seen_at, d.created_at, u.name as created_by_name from timeclock_devices d left join users u on u.id = d.created_by order by d.is_active desc, d.created_at desc") });
}));
hrRouter.post("/timeclock/devices", write, wrap(async (req, res) => {
  const b = z.object({ name: z.string().trim().min(2, "Give the phone a name").max(60) }).parse(req.body);
  const key = newDeviceKey();
  const [d] = await query("insert into timeclock_devices (name, key_hash, created_by) values ($1,$2,$3) returning id, name", [b.name, hashKey(key), req.user!.id]);
  res.status(201).json({ ...d, key });                 // the key is shown once
}));
hrRouter.patch("/timeclock/devices/:id", write, wrap(async (req, res) => {
  const b = z.object({ isActive: z.boolean() }).parse(req.body);
  const [d] = await query("update timeclock_devices set is_active = $2 where id = $1 returning id", [req.params.id, b.isActive]);
  if (!d) throw new AppError(404, "Device not found");
  res.json({ ok: true });
}));

hrRouter.get("/time-logs", wrap(async (req, res) => {
  const q = z.object({ from: reqDate.optional(), to: reqDate.optional(), employeeId: z.string().uuid().optional() }).parse(req.query);
  const today = await phToday({ query: (t: string, p?: any[]) => query(t, p).then((r) => ({ rows: r })) } as any);
  const rows = await query(
    `select l.id, l.kind, l.logged_at, l.work_date::text as work_date, to_char(l.logged_at at time zone 'Asia/Manila', 'HH12:MI AM') as time, l.applied, l.note, (l.photo_key is not null) as has_photo, (l.device_id is null) as manual, to_char(l.logged_at at time zone 'Asia/Manila','YYYY-MM-DD"T"HH24:MI') as local_at,
            to_char(l.logged_at at time zone 'Asia/Manila','HH24:MI') as clock, to_char(e.shift_start,'HH24:MI') as shift_start, to_char(e.shift_end,'HH24:MI') as shift_end,
            e.id as employee_id, e.employee_no, e.last_name || ', ' || e.first_name as name, d.name as device_name
       from time_logs l join employees e on e.id = l.employee_id left join timeclock_devices d on d.id = l.device_id
      where l.work_date between $1 and $2 and ($3::uuid is null or l.employee_id = $3) order by l.logged_at desc limit 1000`, [q.from ?? q.to ?? today, q.to ?? q.from ?? today, q.employeeId ?? null]);
  const open = await query(
    `select distinct on (l.employee_id) e.id as employee_id, e.last_name || ', ' || e.first_name as name, to_char(l.logged_at at time zone 'Asia/Manila', 'HH12:MI AM') as since
       from time_logs l join employees e on e.id = l.employee_id where l.kind = 'IN' and l.logged_at > now() - interval '20 hours'
        and not exists (select 1 from time_logs o where o.employee_id = l.employee_id and o.kind = 'OUT' and o.logged_at > l.logged_at) order by l.employee_id, l.logged_at desc`);
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  // Tag each punch against the employee's shift: a time-in after the start is Late; a time-out before the end is Undertime, after it Overtime.
  const tag = (r: any): { kind: "LATE" | "UNDERTIME" | "OVERTIME"; minutes: number } | null => {
    const s = mins(r.shift_start), e0 = mins(r.shift_end), e = e0 <= s ? e0 + 1440 : e0, t = mins(r.clock);
    if (r.kind === "IN") return t > s && t < e ? { kind: "LATE", minutes: t - s } : null;
    const o = t <= s ? t + 1440 : t;
    return o < e ? { kind: "UNDERTIME", minutes: e - o } : o > e ? { kind: "OVERTIME", minutes: o - e } : null;
  };
  res.json({ items: rows.map((r: any) => ({ ...r, tag: tag(r), photo: r.has_photo ? `/api/hr/time-logs/${r.id}/photo` : null })), clockedIn: open });
}));

hrRouter.get("/time-logs/:id/photo", wrap(async (req, res) => {
  const [l] = await query("select photo_key, photo_url from time_logs where id = $1", [req.params.id]);
  if (!l?.photo_key) throw new AppError(404, "No photo");
  const p = await readPhoto({ key: l.photo_key, url: l.photo_url });
  if (!p) throw new AppError(404, "The photo could not be loaded");
  res.set({ "Content-Type": p.type, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" }).send(p.data);
}));
