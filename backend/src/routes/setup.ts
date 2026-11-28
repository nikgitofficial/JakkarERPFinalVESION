import { Router } from "express";
import { z } from "zod";
import { query, withTx } from "../db/pool";
import { wrap } from "../lib/async";
import { AppError } from "../lib/errors";
import { requireAuth, requireRole } from "../middleware/auth";
import { uuidParams } from "../middleware/validateUuid";
import { audit } from "../services/audit";

export const setupRouter = Router();
uuidParams(setupRouter, "id");
setupRouter.use(requireAuth);

type Field = { key: string; label: string; type?: "text" | "number"; max?: number };
interface Kind { label: string; blurb: string; codeLabel: string; nameLabel: string; fields: Field[] }

const description: Field = { key: "description", label: "Description", max: 200 };

/** The lists this module maintains. The frontend renders its forms and tables from this, so a new list needs no new screen. */
export const KINDS: Record<string, Kind> = {
  "chart-of-account": { label: "Chart Of Account", blurb: "The list of accounts used in the books.", codeLabel: "Account no.", nameLabel: "Account name",
    fields: [{ key: "account_type", label: "Type (Asset, Liability, Equity, Income, Expense)", max: 40 }, { key: "account_group", label: "Account group", max: 60 }] },
  "sub-account-claim": { label: "Sub Account Claim", blurb: "Sub accounts that expenses can be claimed against.", codeLabel: "Code", nameLabel: "Sub account", fields: [description] },
  default: { label: "Default", blurb: "Default values the system can use, one setting per row.", codeLabel: "Setting", nameLabel: "Value", fields: [description] },
  "create-navigation": { label: "Create Navigation", blurb: "A list of shortcuts people may want in the menu. It's a list for now and doesn't change the sidebar yet.", codeLabel: "Code", nameLabel: "Menu name",
    fields: [{ key: "group", label: "Menu group", max: 60 }, { key: "url", label: "Link", max: 120 }] },
  banks: { label: "Banks", blurb: "Bank accounts used for deposits, payments and cheques.", codeLabel: "Code", nameLabel: "Bank name",
    fields: [{ key: "branch", label: "Branch", max: 80 }, { key: "account_no", label: "Account number", max: 40 }, { key: "account_name", label: "Account name", max: 80 }] },
  position: { label: "Position", blurb: "Job titles used in the employee records.", codeLabel: "Code", nameLabel: "Position", fields: [description] },
  department: { label: "Department", blurb: "The departments of the company.", codeLabel: "Code", nameLabel: "Department", fields: [description] },
  "profit-center": { label: "Profit Center", blurb: "Profit centers that sales and costs are reported under.", codeLabel: "Code", nameLabel: "Profit center", fields: [description] },
  subsidiary: { label: "Subsidiary", blurb: "Subsidiary accounts.", codeLabel: "Code", nameLabel: "Subsidiary", fields: [description] },
  units: { label: "Units", blurb: "Units of measure for reference. Stock is always counted in PCS, with BOX and PACK as entry units set on each product.", codeLabel: "Abbreviation", nameLabel: "Unit", fields: [description] },
  "account-group": { label: "Account Group", blurb: "Groups for the chart of accounts.", codeLabel: "Code", nameLabel: "Account group", fields: [description] },
  "expense-profile": { label: "Expense Profile", blurb: "Types of expense.", codeLabel: "Code", nameLabel: "Expense profile", fields: [description] },
  "major-description": { label: "Major Description", blurb: "Major product or item descriptions.", codeLabel: "Code", nameLabel: "Major description", fields: [description] },
  "tax-profile": { label: "Tax Profile", blurb: "Tax types and rates.", codeLabel: "Code", nameLabel: "Tax profile",
    fields: [{ key: "rate", label: "Rate (%)", type: "number" }, description] },
  "delivered-to": { label: "Delivered To", blurb: "Places goods are delivered to.", codeLabel: "Code", nameLabel: "Name",
    fields: [{ key: "address", label: "Address", max: 200 }, { key: "contact", label: "Contact", max: 80 }] },
  "area-or-location": { label: "Area Or Location", blurb: "Sales and delivery areas.", codeLabel: "Code", nameLabel: "Area", fields: [description] },
  branches: { label: "Branches", blurb: "Company branches shown in the branch picker at the top. For now it labels the screen; it doesn't split the data yet.", codeLabel: "Code", nameLabel: "Branch", fields: [{ key: "address", label: "Address", max: 200 }] },
  "sales-teams": { label: "Sales Teams", blurb: "Teams that salespeople belong to.", codeLabel: "Code", nameLabel: "Team", fields: [{ key: "leader", label: "Team leader", max: 80 }, description] },
  tags: { label: "Tags", blurb: "Labels you can use to group customers, products and opportunities.", codeLabel: "Code", nameLabel: "Tag", fields: [description] },
  "shipping-method": { label: "Shipping Method", blurb: "How goods are sent to customers.", codeLabel: "Code", nameLabel: "Method", fields: [{ key: "carrier", label: "Carrier", max: 80 }, description] },
  "uom-category": { label: "UoM Categories", blurb: "Groups of units that convert into each other, such as Weight or Count.", codeLabel: "Code", nameLabel: "Category", fields: [description] },
  "product-categories": { label: "Product Categories", blurb: "Categories for stock items.", codeLabel: "Code", nameLabel: "Category", fields: [{ key: "parent", label: "Parent category", max: 80 }] },
  "operation-type": { label: "Operation Types", blurb: "Kinds of warehouse operation: receipts, deliveries, internal transfers.", codeLabel: "Code", nameLabel: "Operation", fields: [{ key: "type", label: "Type (Receipt, Delivery, Internal)", max: 40 }, { key: "warehouse", label: "Warehouse", max: 80 }] },
  "putaway-rule": { label: "Putaway Rules", blurb: "Where incoming goods should be stored.", codeLabel: "Code", nameLabel: "Rule", fields: [{ key: "category", label: "Product category", max: 80 }, { key: "location", label: "Store in", max: 80 }] },
  "vendor-pricelist": { label: "Vendor Pricelists", blurb: "Agreed supplier prices, for reference when buying.", codeLabel: "Code", nameLabel: "Product", fields: [{ key: "vendor", label: "Vendor", max: 80 }, { key: "price", label: "Price", type: "number" }, { key: "min_qty", label: "Minimum qty", type: "number" }] },
  "industry-type": { label: "Industry Type", blurb: "Industry types for customers.", codeLabel: "Code", nameLabel: "Industry type", fields: [description] },
};

function kindOf(slug: string): Kind {
  const k = KINDS[slug];
  if (!k) throw new AppError(404, "That list doesn't exist");
  return k;
}

function schemaFor(k: Kind) {
  const details: Record<string, z.ZodTypeAny> = {};
  for (const f of k.fields) {
    details[f.key] = f.type === "number"
      ? z.preprocess((v) => (v === "" || v == null ? null : v), z.coerce.number({ invalid_type_error: `${f.label}: enter a number` }).min(0).max(100_000).nullable())
      : z.string().trim().max(f.max ?? 200).nullish().transform((v) => v || null);
  }
  return z.object({
    code: z.string().trim().min(1).max(20).regex(/^[A-Za-z0-9_.-]+$/, "Letters, numbers, . - _ only").transform((s) => s.toUpperCase()),
    name: z.string().trim().min(2).max(120),
    details: z.object(details).partial().default({}),
  });
}

setupRouter.get("/:kind", wrap(async (req, res) => {
  const k = kindOf(req.params.kind);
  const items = await query(
    "select id, code, name, details, is_active from setup_items where kind = $1 order by is_active desc, name", [req.params.kind]);
  res.json({ kind: req.params.kind, label: k.label, blurb: k.blurb, codeLabel: k.codeLabel, nameLabel: k.nameLabel, fields: k.fields, items });
}));

// Setup lists are maintained by management (administrators always pass); everyone signed in can read them.
const write: import("express").RequestHandler = (req, res, next) =>
  // HR also maintains the departments, positions and branches that employees are filed under.
  requireRole(...(["department", "position", "branches"].includes(req.params.kind) ? (["management", "hr"] as const) : (["management"] as const)))(req, res, next);

setupRouter.post("/:kind", write, wrap(async (req, res) => {
  const k = kindOf(req.params.kind);
  const b = schemaFor(k).parse(req.body);
  const row = await withTx(async (c) => {
    const { rows: [r] } = await c.query(
      "insert into setup_items (kind, code, name, details) values ($1,$2,$3,$4) returning id, code, name, details, is_active",
      [req.params.kind, b.code, b.name, JSON.stringify(b.details)]);
    await audit(c, { user: req.user!, action: "setup.create", entityType: "setup_item", entityId: r.id, summary: `${k.label}: ${r.code} ${r.name} added`, data: { kind: req.params.kind } });
    return r;
  });
  res.status(201).json(row);
}));

setupRouter.patch("/:kind/:id", write, wrap(async (req, res) => {
  const k = kindOf(req.params.kind);
  const b = schemaFor(k).pick({ name: true, details: true }).partial().extend({ is_active: z.boolean().optional() }).parse(req.body);
  if (b.name === undefined && b.details === undefined && b.is_active === undefined) throw new AppError(400, "Nothing to change");
  const row = await withTx(async (c) => {
    const { rows: [r] } = await c.query(
      `update setup_items set name = coalesce($3,name), details = coalesce($4::jsonb,details), is_active = coalesce($5,is_active), updated_at = now()
        where id = $1 and kind = $2 returning id, code, name, details, is_active`,
      [req.params.id, req.params.kind, b.name ?? null, b.details ? JSON.stringify(b.details) : null, b.is_active ?? null]);
    if (!r) throw new AppError(404, `${k.label} entry not found`);
    await audit(c, { user: req.user!, action: "setup.update", entityType: "setup_item", entityId: r.id, summary: `${k.label}: ${r.code} ${r.name} updated`, data: { kind: req.params.kind, is_active: b.is_active } });
    return r;
  });
  res.json(row);
}));
