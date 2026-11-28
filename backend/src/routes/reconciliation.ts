import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { opt, uuid } from "../lib/validators";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { buildSheet, closeTrip, listTrips, recordCashRemittance, saveExplanations } from "../services/reconciliation";

export const reconciliationRouter = Router();
uuidParams(reconciliationRouter, "id");
reconciliationRouter.use(requireAuth, requireRole("logistics", "finance", "warehouse", "management"));

const explain = requireRole("logistics", "warehouse", "finance");
const cashier = requireRole("finance");
const closer = requireRole("finance", "logistics");

reconciliationRouter.get("/trips", wrap(async (req, res) => {
  const { status } = z.object({ status: z.enum(["OPEN", "CLOSED"]).default("OPEN") }).parse(req.query);
  res.json({ items: await listTrips({ query: (t, p) => query(t, p).then((rows) => ({ rows })) }, status) });
}));

reconciliationRouter.get("/trips/:id", wrap(async (req, res) => {
  res.json(await buildSheet({ query: (t, p) => query(t, p).then((rows) => ({ rows })) }, req.params.id));
}));

reconciliationRouter.put("/trips/:id/explanations", explain, wrap(async (req, res) => {
  const b = z.object({
    notes: opt(500),
    lines: z.array(z.object({ productId: uuid, explanation: opt(300) })).max(500),
  }).parse(req.body);
  await withTx((c) => saveExplanations(c, req.user!, req.params.id, b));
  res.json({ ok: true });
}));

reconciliationRouter.put("/trips/:id/cash", cashier, wrap(async (req, res) => {
  const b = z.object({
    remitted: z.coerce.number({ invalid_type_error: "Enter the amount handed over" }).min(0).max(1_000_000_000)
      .refine((n) => Math.abs(n * 100 - Math.round(n * 100)) < 1e-6, "Use at most 2 decimals"),
    explanation: opt(300),
  }).parse(req.body);
  await withTx((c) => recordCashRemittance(c, req.user!, req.params.id, b));
  res.json({ ok: true });
}));

reconciliationRouter.post("/trips/:id/close", closer, wrap(async (req, res) => {
  res.json(await withTx((c) => closeTrip(c, req.user!, req.params.id)));
}));
