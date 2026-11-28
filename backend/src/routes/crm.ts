import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { isoDate, money, opt, uuid } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";

export const crmRouter = Router();
uuidParams(crmRouter, "id");
crmRouter.use(requireAuth, requireRole("sales", "management", "finance"));
const canManage = requireRole("sales", "management");

const oppCols = `o.id, o.title, o.customer_name, o.email, o.phone, o.expected_revenue::float8 as expected_revenue, o.priority, o.stage_id, o.owner_id,
  u.name as owner_name, o.expected_close::text as expected_close, o.notes, o.status, o.lost_reason, o.created_at`;

/** The kanban board: every stage with its open opportunities. mine=true limits it to the signed-in person's. */
crmRouter.get("/board", wrap(async (req, res) => {
  const mine = req.query.mine === "true";
  const stages = await query("select id, name, position, is_won from crm_stages order by position");
  const opps = await query(
    `select ${oppCols} from crm_opportunities o join users u on u.id = o.owner_id
      where o.status <> 'LOST' and ($1::uuid is null or o.owner_id = $1) order by o.priority desc, o.created_at desc`, [mine ? req.user!.id : null]);
  res.json({ stages: stages.map((s: any) => ({ ...s, items: opps.filter((o: any) => o.stage_id === s.id) })) });
}));

crmRouter.post("/stages", canManage, wrap(async (req, res) => {
  const b = z.object({ name: z.string().trim().min(2).max(40) }).parse(req.body);
  const [s] = await query(
    "insert into crm_stages (name, position) values ($1, (select coalesce(max(position),0)+1 from crm_stages)) on conflict (name) do nothing returning id", [b.name]);
  if (!s) throw new AppError(409, "A stage with that name already exists");
  res.status(201).json({ id: s.id });
}));

const oppBody = z.object({
  title: z.string().trim().min(2, "Give the opportunity a title").max(120),
  customer_name: opt(120), email: opt(120), phone: opt(40),
  expected_revenue: money.default(0), priority: z.coerce.number().int().min(0).max(3).default(0),
  stage_id: uuid.optional(), expected_close: z.union([isoDate, z.literal("")]).nullish().transform((v) => v || null), notes: opt(1000),
});

crmRouter.post("/opportunities", canManage, wrap(async (req, res) => {
  const b = oppBody.parse(req.body);
  const [stage] = await query(b.stage_id ? "select id, is_won from crm_stages where id = $1" : "select id, is_won from crm_stages order by position limit 1", b.stage_id ? [b.stage_id] : []);
  if (!stage) throw new AppError(400, "Pick a stage");
  const [o] = await query(
    `insert into crm_opportunities (title, customer_name, email, phone, expected_revenue, priority, stage_id, owner_id, expected_close, notes, status)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning id`,
    [b.title, b.customer_name, b.email, b.phone, b.expected_revenue, b.priority, stage.id, req.user!.id, b.expected_close, b.notes, stage.is_won ? "WON" : "OPEN"]);
  res.status(201).json({ id: o.id });
}));

crmRouter.put("/opportunities/:id", canManage, wrap(async (req, res) => {
  const b = oppBody.parse(req.body);
  const [o] = await query(
    `update crm_opportunities set title=$2, customer_name=$3, email=$4, phone=$5, expected_revenue=$6, priority=$7, expected_close=$8, notes=$9, updated_at=now() where id=$1 returning id`,
    [req.params.id, b.title, b.customer_name, b.email, b.phone, b.expected_revenue, b.priority, b.expected_close, b.notes]);
  if (!o) throw new AppError(404, "Opportunity not found");
  res.json({ ok: true });
}));

/** Drag between columns. Moving into the Won stage marks it won; moving out reopens it. */
crmRouter.post("/opportunities/:id/move", canManage, wrap(async (req, res) => {
  const b = z.object({ stage_id: uuid }).parse(req.body);
  const [s] = await query("select id, is_won from crm_stages where id = $1", [b.stage_id]);
  if (!s) throw new AppError(400, "That stage doesn't exist");
  const [o] = await query("update crm_opportunities set stage_id=$2, status=$3, updated_at=now() where id=$1 and status <> 'LOST' returning id", [req.params.id, s.id, s.is_won ? "WON" : "OPEN"]);
  if (!o) throw new AppError(404, "Opportunity not found");
  res.json({ ok: true });
}));

crmRouter.post("/opportunities/:id/lost", canManage, wrap(async (req, res) => {
  const b = z.object({ reason: z.string().trim().min(3, "Give a reason").max(200) }).parse(req.body);
  await withTx(async (c) => {
    const { rows: [o] } = await c.query("update crm_opportunities set status='LOST', lost_reason=$2, updated_at=now() where id=$1 and status <> 'LOST' returning id, title", [req.params.id, b.reason]);
    if (!o) throw new AppError(404, "Opportunity not found");
    await audit(c, { user: req.user!, action: "crm.lost", entityType: "crm_opportunity", entityId: o.id, summary: `Opportunity "${o.title}" marked lost`, data: { reason: b.reason } });
  });
  res.json({ ok: true });
}));

crmRouter.get("/report", wrap(async (_req, res) => {
  const rows = await query(
    `select s.name as stage, count(o.id)::int as deals, coalesce(sum(o.expected_revenue),0)::float8 as revenue
       from crm_stages s left join crm_opportunities o on o.stage_id = s.id and o.status <> 'LOST' group by s.id order by s.position`);
  const [lost] = await query("select count(*)::int as deals, coalesce(sum(expected_revenue),0)::float8 as revenue from crm_opportunities where status = 'LOST'");
  res.json({ rows, lost });
}));
