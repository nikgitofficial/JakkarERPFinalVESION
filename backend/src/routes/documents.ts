import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { DOC_TYPES, type DocField, type DocType } from "../lib/docTypes";
import { AppError } from "../lib/errors";
import { isoDate } from "../lib/validators";
import { requireAuth, type AuthUser, type Role } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";

export const documentsRouter = Router();
uuidParams(documentsRouter, "id");
documentsRouter.use(requireAuth);

const ok = (u: AuthUser, roles: Role[]) => u.role === "admin" || roles.includes(u.role);
const typeOf = (slug: string): DocType => {
  const t = DOC_TYPES[slug];
  if (!t) throw new AppError(404, "That document type doesn't exist");
  return t;
};
const mustSee = (u: AuthUser, t: DocType) => { if (!ok(u, t.view)) throw new AppError(403, "You don't have access to this screen"); };

const cents = (n: number) => Math.round(n * 100);

function fieldSchema(f: DocField, inLine: boolean): z.ZodTypeAny {
  if (f.type === "number") {
    return inLine
      ? z.preprocess((v) => (v === "" || v == null ? 0 : v), z.coerce.number({ invalid_type_error: `${f.label}: enter a number` }).min(0, `${f.label} can't be negative`).max(1_000_000_000))
      : z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number({ invalid_type_error: `${f.label}: enter a number` }).min(-1_000_000_000_000).max(1_000_000_000_000).nullable());
  }
  if (f.type === "date") return z.union([isoDate, z.literal(""), z.null(), z.undefined()]).transform((v) => v || null);
  if (f.type === "select") return f.required ? z.enum(f.options as [string, ...string[]]) : z.enum(f.options as [string, ...string[]]).nullish();
  return z.string().trim().max(f.max ?? 200).nullish().transform((v) => v || null);
}

function bodySchema(t: DocType) {
  const details: Record<string, z.ZodTypeAny> = {};
  for (const f of t.fields) details[f.key] = fieldSchema(f, false);
  const line: Record<string, z.ZodTypeAny> = {};
  for (const f of t.lines ?? []) line[f.key] = fieldSchema(f, true);
  return z.object({
    doc_date: isoDate,
    party: z.string().trim().max(120).nullish().transform((v) => v || null),
    remarks: z.string().trim().max(300).nullish().transform((v) => v || null),
    amount: t.amount === "manual" ? z.coerce.number({ invalid_type_error: "Enter the amount" }).gt(0, "Enter an amount above zero").max(1_000_000_000_000) : z.any().optional(),
    details: z.object(details).partial().default({}),
    lines: t.lines ? z.array(z.object(line)).min(1, "Add at least one line").max(200) : z.any().optional(),
  });
}

/** The document amount, worked out on the server from the lines so a client can't send a different total. */
function totalOf(t: DocType, lines: Record<string, unknown>[], manual: number | undefined): number {
  if (t.amount === "none") return 0;
  if (t.amount === "manual") return manual ?? 0;
  let c = 0;
  for (const l of lines) {
    if (!t.lineTotal) break;
    c += "sum" in t.lineTotal ? cents(Number(l[t.lineTotal.sum] ?? 0)) : cents(Number(l[t.lineTotal.product[0]] ?? 0) * Number(l[t.lineTotal.product[1]] ?? 0));
  }
  return c / 100;
}

function checkLines(t: DocType, lines: Record<string, unknown>[]) {
  if (!t.lines) return;
  const first = t.lines[0].key;
  lines.forEach((l, i) => { if (!String(l[first] ?? "").trim()) throw new AppError(400, `Line ${i + 1}: fill in "${t.lines![0].label}"`); });
  if (t.balanced) {
    const [a, b] = t.balanced;
    const da = lines.reduce((s, l) => s + cents(Number(l[a] ?? 0)), 0), db = lines.reduce((s, l) => s + cents(Number(l[b] ?? 0)), 0);
    if (da !== db) throw new AppError(400, `${t.lines.find((f) => f.key === a)!.label} and ${t.lines.find((f) => f.key === b)!.label} must be equal`);
    if (da === 0) throw new AppError(400, "Enter at least one amount");
  }
}

const cols = `d.id, d.doc_type, d.doc_no, d.doc_date::text as doc_date, d.status, d.party, d.amount::float8 as amount, d.remarks, d.details, d.lines,
  d.cancel_reason, d.created_at, d.approved_at, d.posted_at, cu.name as created_by_name, au.name as approved_by_name, d.source_no,
  (select coalesce(json_agg(json_build_object('type', c.doc_type, 'doc_no', c.doc_no) order by c.created_at), '[]'::json) from documents c where c.source_id = d.id) as children`;
const from = "from documents d join users cu on cu.id = d.created_by left join users au on au.id = d.approved_by";

// ---- Post to GL queue (accounting documents that are approved and waiting) ----
const glTypes = Object.entries(DOC_TYPES).filter(([, t]) => t.post.length).map(([k]) => k);

documentsRouter.get("/gl/queue", wrap(async (req, res) => {
  if (!ok(req.user!, ["finance"])) throw new AppError(403, "Only Finance can post to the general ledger");
  res.json({ items: await query(`select ${cols} ${from} where d.status = 'APPROVED' and d.doc_type = any($1) order by d.doc_date, d.created_at`, [glTypes]) });
}));

documentsRouter.post("/gl/post", wrap(async (req, res) => {
  if (!ok(req.user!, ["finance"])) throw new AppError(403, "Only Finance can post to the general ledger");
  const { ids } = z.object({ ids: z.array(z.string().uuid()).min(1).max(200) }).parse(req.body);
  const posted = await withTx(async (c) => {
    const { rows } = await c.query(
      `update documents set status='POSTED', posted_by=$2, posted_at=now(), updated_at=now()
        where id = any($1) and status='APPROVED' and doc_type = any($3) returning id, doc_no, doc_type`, [ids, req.user!.id, glTypes]);
    for (const r of rows) await audit(c, { user: req.user!, action: "document.post", entityType: "document", entityId: r.id, summary: `${r.doc_no} posted to GL`, data: { doc_type: r.doc_type } });
    return rows.length;
  });
  res.json({ posted });
}));

// ---- Per type ----
documentsRouter.get("/:type", wrap(async (req, res) => {
  const slug = req.params.type; const t = typeOf(slug);
  mustSee(req.user!, t);
  const q = z.object({ status: z.enum(["DRAFT", "APPROVED", "POSTED", "CANCELLED"]).optional(), search: z.string().trim().max(60).optional() }).parse(req.query);
  const items = await query(
    `select ${cols} ${from} where d.doc_type = $1 and ($2::text is null or d.status = $2)
       and ($3::text is null or d.doc_no ilike $3 or d.party ilike $3) order by d.doc_date desc, d.created_at desc limit 200`,
    [slug, q.status ?? null, q.search ? `%${q.search.replace(/[\\%_]/g, (m) => `\\${m}`)}%` : null]);
  res.json({
    type: slug, label: t.label, blurb: t.blurb, group: t.group, party: t.party, fields: t.fields, lines: t.lines, lineTotal: t.lineTotal, amount: t.amount, balanced: t.balanced ?? null,
    convertTo: (t.convertTo ?? []).filter((k) => ok(req.user!, DOC_TYPES[k].write)).map((k) => ({ type: k, label: DOC_TYPES[k].label })),
    canWrite: ok(req.user!, t.write), canApprove: ok(req.user!, t.approve), canPost: t.post.length > 0 && ok(req.user!, t.post), items,
  });
}));

documentsRouter.post("/:type", wrap(async (req, res) => {
  const slug = req.params.type; const t = typeOf(slug);
  if (!ok(req.user!, t.write)) throw new AppError(403, "You can't create this document");
  const b = bodySchema(t).parse(req.body);
  const lines = (b.lines ?? []) as Record<string, unknown>[];
  checkLines(t, lines);
  const doc = await withTx(async (c) => {
    const { rows: [n] } = await c.query(
      "insert into doc_counters (doc_type, last_no) values ($1, 1) on conflict (doc_type) do update set last_no = doc_counters.last_no + 1 returning last_no", [slug]);
    const docNo = `${t.prefix}-${String(n.last_no).padStart(4, "0")}`;
    const { rows: [d] } = await c.query(
      `insert into documents (doc_type, doc_no, doc_date, party, amount, remarks, details, lines, created_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9) returning id, doc_no`,
      [slug, docNo, b.doc_date, b.party, totalOf(t, lines, b.amount), b.remarks, JSON.stringify(b.details), JSON.stringify(lines), req.user!.id]);
    await audit(c, { user: req.user!, action: "document.create", entityType: "document", entityId: d.id, summary: `${t.label} ${d.doc_no} created`, data: { doc_type: slug } });
    return d;
  });
  res.status(201).json(doc);
}));

async function load(c: { query: (s: string, p?: unknown[]) => Promise<{ rows: any[] }> }, slug: string, id: string) {
  const { rows: [d] } = await c.query("select id, doc_no, status from documents where id = $1 and doc_type = $2 for update", [id, slug]);
  if (!d) throw new AppError(404, "Document not found");
  return d as { id: string; doc_no: string; status: string };
}

documentsRouter.patch("/:type/:id", wrap(async (req, res) => {
  const slug = req.params.type; const t = typeOf(slug);
  if (!ok(req.user!, t.write)) throw new AppError(403, "You can't edit this document");
  const b = bodySchema(t).parse(req.body);
  const lines = (b.lines ?? []) as Record<string, unknown>[];
  checkLines(t, lines);
  await withTx(async (c) => {
    const d = await load(c, slug, req.params.id);
    if (d.status !== "DRAFT") throw new AppError(409, "Only draft documents can be edited");
    await c.query(
      `update documents set doc_date=$2, party=$3, amount=$4, remarks=$5, details=$6, lines=$7, updated_at=now() where id=$1`,
      [d.id, b.doc_date, b.party, totalOf(t, lines, b.amount), b.remarks, JSON.stringify(b.details), JSON.stringify(lines)]);
    await audit(c, { user: req.user!, action: "document.update", entityType: "document", entityId: d.id, summary: `${t.label} ${d.doc_no} edited`, data: { doc_type: slug } });
  });
  res.json({ ok: true });
}));

documentsRouter.post("/:type/:id/approve", wrap(async (req, res) => {
  const slug = req.params.type; const t = typeOf(slug);
  if (!ok(req.user!, t.approve)) throw new AppError(403, "Only management can approve this");
  await withTx(async (c) => {
    const d = await load(c, slug, req.params.id);
    if (d.status !== "DRAFT") throw new AppError(409, "Only draft documents can be approved");
    await c.query("update documents set status='APPROVED', approved_by=$2, approved_at=now(), updated_at=now() where id=$1", [d.id, req.user!.id]);
    await audit(c, { user: req.user!, action: "document.approve", entityType: "document", entityId: d.id, summary: `${t.label} ${d.doc_no} approved`, data: { doc_type: slug } });
  });
  res.json({ ok: true });
}));

documentsRouter.post("/:type/:id/cancel", wrap(async (req, res) => {
  const slug = req.params.type; const t = typeOf(slug);
  if (!ok(req.user!, t.write) && !ok(req.user!, t.approve)) throw new AppError(403, "You can't cancel this document");
  const { reason } = z.object({ reason: z.string().trim().min(3, "Give a reason").max(200) }).parse(req.body);
  await withTx(async (c) => {
    const d = await load(c, slug, req.params.id);
    if (d.status === "POSTED" || d.status === "CANCELLED") throw new AppError(409, `A ${d.status.toLowerCase()} document can't be cancelled`);
    await c.query("update documents set status='CANCELLED', cancel_reason=$2, updated_at=now() where id=$1", [d.id, reason]);
    await audit(c, { user: req.user!, action: "document.cancel", entityType: "document", entityId: d.id, summary: `${t.label} ${d.doc_no} cancelled: ${reason}`, data: { doc_type: slug } });
  });
  res.json({ ok: true });
}));

/** Turns an approved document into a draft of another kind, carrying over the party, lines and matching fields. */
documentsRouter.post("/:type/:id/convert", wrap(async (req, res) => {
  const slug = req.params.type; const t = typeOf(slug);
  const { to } = z.object({ to: z.string() }).parse(req.body);
  const target = DOC_TYPES[to];
  if (!target || !(t.convertTo ?? []).includes(to)) throw new AppError(400, `A ${t.label.toLowerCase()} can't be turned into that`);
  if (!ok(req.user!, target.write)) throw new AppError(403, `You can't create a ${target.label.toLowerCase()}`);
  const made = await withTx(async (c) => {
    const { rows: [src] } = await c.query("select * from documents where id = $1 and doc_type = $2 for update", [req.params.id, slug]);
    if (!src) throw new AppError(404, "Document not found");
    if (src.status !== "APPROVED" && src.status !== "POSTED") throw new AppError(409, "Approve the document before turning it into another one");
    const details: Record<string, unknown> = {};
    for (const f of target.fields) if (src.details?.[f.key] != null && t.fields.some((x) => x.key === f.key)) details[f.key] = src.details[f.key];
    const lines = target.lines
      ? (src.lines as Record<string, unknown>[]).map((l) => Object.fromEntries(target.lines!.map((f) => [f.key, l[f.key] ?? (f.type === "number" ? 0 : "")])))
      : [];
    const amount = target.amount === "manual" ? Number(src.amount) : totalOf(target, lines, undefined);
    if (target.amount === "manual" && !(amount > 0)) throw new AppError(409, "This document has no amount to carry over");
    const { rows: [n] } = await c.query(
      "insert into doc_counters (doc_type, last_no) values ($1, 1) on conflict (doc_type) do update set last_no = doc_counters.last_no + 1 returning last_no", [to]);
    const docNo = `${target.prefix}-${String(n.last_no).padStart(4, "0")}`;
    const { rows: [d] } = await c.query(
      `insert into documents (doc_type, doc_no, doc_date, party, amount, remarks, details, lines, created_by, source_id, source_no)
       values ($1,$2,current_date,$3,$4,$5,$6,$7,$8,$9,$10) returning id, doc_no`,
      [to, docNo, target.party ? src.party : null, amount, src.remarks, JSON.stringify(details), JSON.stringify(lines), req.user!.id, src.id, src.doc_no]);
    await audit(c, { user: req.user!, action: "document.convert", entityType: "document", entityId: d.id, summary: `${target.label} ${d.doc_no} created from ${t.label} ${src.doc_no}`, data: { from: slug, to } });
    return { ...d, type: to };
  });
  res.status(201).json(made);
}));
