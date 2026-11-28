import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";

/** Salesmen, drivers and helpers. They are people on the delivery team, not logins. */
export const crewRouter = Router();
uuidParams(crewRouter, "id");
crewRouter.use(requireAuth, requireRole("logistics", "sales", "management", "warehouse", "finance"));
const manage = requireRole("management", "logistics"); // admin always passes

const code = z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/, "Letters, numbers, - _ only").transform((s) => s.toUpperCase());
const opt = (n: number) => z.string().trim().max(n).nullish().transform((v) => v || null);
const optId = z.string().uuid().nullish().or(z.literal("")).transform((v) => v || null);

const dupMsg = (e: any) => { if (e?.code === "23505") throw new AppError(409, "That code is already used"); throw e; };

for (const [kind, table, label] of [["drivers", "drivers", "Driver"], ["helpers", "helpers", "Helper"]] as const) {
  const body = z.object({ code, name: z.string().trim().min(2).max(80), phone: opt(30),
    ...(kind === "drivers" ? { licenseNo: opt(30) } : {}), isActive: z.boolean().optional() });
  crewRouter.get(`/${kind}`, wrap(async (_req, res) => {
    res.json({ items: await query(`select * from ${table} order by is_active desc, name`) });
  }));
  crewRouter.post(`/${kind}`, manage, wrap(async (req, res) => {
    const b: any = body.parse(req.body);
    const row = await withTx(async (c) => {
      const { rows: [r] } = await c.query(
        kind === "drivers" ? "insert into drivers (code,name,phone,license_no) values ($1,$2,$3,$4) returning *" : "insert into helpers (code,name,phone) values ($1,$2,$3) returning *",
        kind === "drivers" ? [b.code, b.name, b.phone, b.licenseNo] : [b.code, b.name, b.phone]).catch(dupMsg);
      await audit(c, { user: req.user!, action: `${kind}.create`, entityType: kind, entityId: r.id, summary: `${label} ${r.code} created` });
      return r;
    });
    res.status(201).json(row);
  }));
  crewRouter.patch(`/${kind}/:id`, manage, wrap(async (req, res) => {
    const b: any = body.partial().parse(req.body);
    const row = await withTx(async (c) => {
      const { rows: [cur] } = await c.query(`select * from ${table} where id = $1 for update`, [req.params.id]);
      if (!cur) throw new AppError(404, `${label} not found`);
      const m = { ...cur, ...b, license_no: b.licenseNo !== undefined ? b.licenseNo : cur.license_no, is_active: b.isActive ?? cur.is_active };
      const { rows: [r] } = await c.query(
        kind === "drivers" ? "update drivers set code=$2,name=$3,phone=$4,license_no=$5,is_active=$6 where id=$1 returning *" : "update helpers set code=$2,name=$3,phone=$4,is_active=$6 where id=$1 returning *",
        kind === "drivers" ? [cur.id, m.code, m.name, m.phone, m.license_no, m.is_active] : [cur.id, m.code, m.name, m.phone, null, m.is_active]).catch(dupMsg);
      await audit(c, { user: req.user!, action: `${kind}.update`, entityType: kind, entityId: r.id, summary: `${label} ${r.code} updated` });
      return r;
    });
    res.json(row);
  }));
}

// ---- Salesmen -------------------------------------------------------------------

const SALESMAN_SQL = `
  select s.id, s.code, s.name, s.phone, s.is_active, s.kind, s.route_id, s.vehicle_id, s.driver_id, s.helper_id, s.user_id,
         r.code as route_code, r.name as route_name, r.warehouse_id, w.name as warehouse_name,
         v.name as truck_name, v.model as truck_model, v.plate_no as truck_plate,
         d.name as driver_name, h.name as helper_name
    from salesmen s left join routes r on r.id = s.route_id left join locations w on w.id = r.warehouse_id
    left join locations v on v.id = s.vehicle_id left join drivers d on d.id = s.driver_id left join helpers h on h.id = s.helper_id`;

crewRouter.get("/salesmen", wrap(async (req, res) => {
  const all = req.query.all === "1";
  res.json({ items: await query(`${SALESMAN_SQL} ${all ? "" : "where s.is_active"} order by s.is_active desc, s.name`) });
}));

const salesmanBody = z.object({ code, name: z.string().trim().min(2).max(80), phone: opt(30),
  routeId: optId, vehicleId: optId, driverId: optId, helperId: optId, kind: z.enum(["BOOKING", "ROUTE_VAN"]).default("BOOKING"), isActive: z.boolean().optional() });

async function checkRefs(c: { query: (t: string, p?: any[]) => Promise<{ rows: any[] }> }, b: { routeId?: string | null; vehicleId?: string | null; driverId?: string | null; helperId?: string | null }) {
  const chk = async (id: string | null | undefined, sql: string, msg: string) => {
    if (!id) return;
    const { rows } = await c.query(sql, [id]);
    if (!rows.length) throw new AppError(400, msg);
  };
  await chk(b.routeId, "select 1 from routes where id = $1 and is_active", "Choose an active route");
  await chk(b.vehicleId, "select 1 from locations where id = $1 and is_active and type = 'VEHICLE'", "Choose an active truck");
  await chk(b.driverId, "select 1 from drivers where id = $1 and is_active", "Choose an active driver");
  await chk(b.helperId, "select 1 from helpers where id = $1 and is_active", "Choose an active helper");
}

crewRouter.post("/salesmen", manage, wrap(async (req, res) => {
  const b = salesmanBody.parse(req.body);
  const row = await withTx(async (c) => {
    await checkRefs(c, b);
    const { rows: [r] } = await c.query(
      "insert into salesmen (code,name,phone,route_id,vehicle_id,driver_id,helper_id,kind) values ($1,$2,$3,$4,$5,$6,$7,$8) returning id, code",
      [b.code, b.name, b.phone, b.routeId, b.vehicleId, b.driverId, b.helperId, b.kind]).catch(dupMsg);
    await audit(c, { user: req.user!, action: "salesman.create", entityType: "salesman", entityId: r.id, summary: `Salesman ${r.code} created` });
    return r;
  });
  res.status(201).json(row);
}));

crewRouter.patch("/salesmen/:id", manage, wrap(async (req, res) => {
  const b = salesmanBody.partial().parse(req.body);
  const row = await withTx(async (c) => {
    const { rows: [cur] } = await c.query("select * from salesmen where id = $1 for update", [req.params.id]);
    if (!cur) throw new AppError(404, "Salesman not found");
    const pick = (k: "routeId" | "vehicleId" | "driverId" | "helperId", col: string) => (b[k] !== undefined ? b[k] : cur[col]);
    const m = { code: b.code ?? cur.code, name: b.name ?? cur.name, phone: b.phone !== undefined ? b.phone : cur.phone,
      routeId: pick("routeId", "route_id"), vehicleId: pick("vehicleId", "vehicle_id"), driverId: pick("driverId", "driver_id"), helperId: pick("helperId", "helper_id"),
      isActive: b.isActive ?? cur.is_active, kind: b.kind ?? cur.kind };
    await checkRefs(c, { routeId: b.routeId, vehicleId: b.vehicleId, driverId: b.driverId, helperId: b.helperId });
    const { rows: [r] } = await c.query(
      `update salesmen set code=$2,name=$3,phone=$4,route_id=$5,vehicle_id=$6,driver_id=$7,helper_id=$8,is_active=$9,kind=$10,updated_at=now() where id=$1 returning id, code`,
      [cur.id, m.code, m.name, m.phone, m.routeId, m.vehicleId, m.driverId, m.helperId, m.isActive, m.kind]).catch(dupMsg);
    await audit(c, { user: req.user!, action: "salesman.update", entityType: "salesman", entityId: r.id, summary: `Salesman ${r.code} updated` });
    return r;
  });
  res.json(row);
}));
