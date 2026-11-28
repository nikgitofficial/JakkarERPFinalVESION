import bcrypt from "bcryptjs";
import { env } from "../config/env";
import { pool, withTx } from "./pool";
import { postMovement } from "../services/inventory";

/**
 * Development: creates the administrator plus sample master data.
 * Production (NODE_ENV=production): creates the administrator and a main warehouse, and refuses a weak or default password.
 * Pass --demo to load the sample data in production too (for a demo or training system).
 */
const demo = env.NODE_ENV !== "production" || process.argv.includes("--demo");

async function main() {
  if (env.NODE_ENV === "production" && (env.SEED_ADMIN_PASSWORD === "ChangeMe123!" || env.SEED_ADMIN_PASSWORD.length < 12)) {
    throw new Error("Set SEED_ADMIN_PASSWORD to something other than the default, at least 12 characters, before seeding production.");
  }
  await withTx(async (c) => {
    const { rows: [admin] } = await c.query(
      `insert into users (email, name, role, password_hash) values ($1,'System Admin','admin',$2)
       on conflict (lower(email)) do update set updated_at = now() returning id`,
      [env.SEED_ADMIN_EMAIL, await bcrypt.hash(env.SEED_ADMIN_PASSWORD, 12)]);
    // Every system needs one warehouse to receive stock into (the quarantine location comes from the migrations).
    await c.query(`insert into locations (code,name,type) values ('MAIN','Main Warehouse','WAREHOUSE') on conflict (code) do nothing`);
    if (!demo) return; // production: no sample data

    await c.query(
      `insert into suppliers (code,name,contact_name,payment_terms) values ('SUP-X','Supplier X','Ana Reyes','30 days')
       on conflict (code) do nothing`);

    const { rows: [main] } = await c.query(
      `insert into locations (code,name,type) values ('MAIN','Main Warehouse','WAREHOUSE')
       on conflict (code) do update set name = excluded.name returning id`);
    await c.query(`insert into locations (code,name,type) values ('TRK-ABC123','Truck ABC-123','VEHICLE') on conflict (code) do nothing`);

    // 1 PACK = 10 PCS, 1 BOX = 12 PACKS = 120 PCS (the example in the process flow deck)
    const sample = [
      ["PRD-A", "Product A", "Beverages", 10, 12, 600, 480, 55],
      ["PRD-B", "Product B", "Snacks", 6, 8, 240, 320, 12],
      ["PRD-C", "Product C", "Household", 12, 6, 360, 410, 4],
    ] as const;
    for (const [sku, name, cat, pcsPack, packsBox, reorder, cost, openBox] of sample) {
      const { rows: [p] } = await c.query(
        `insert into products (sku,name,category,pcs_per_pack,packs_per_box,reorder_level_pcs,cost_price)
         values ($1,$2,$3,$4,$5,$6,$7) on conflict (sku) do nothing returning id`,
        [sku, name, cat, pcsPack, packsBox, reorder, cost]);
      if (p) {
        await postMovement(c, { productId: p.id, locationId: main.id, type: "RECEIPT", direction: "IN",
          unit: "BOX", qty: openBox, reason: "Opening balance", referenceType: "OPENING", userId: admin.id });
      }
    }

    // D2: price levels, prices per BOX, and a sample customer
    const levels: Record<string, string> = {};
    for (const [code, name, def] of [["WHOLESALE", "Wholesale", true], ["DEALER", "Dealer", false]] as const) {
      const { rows: [l] } = await c.query(
        `insert into price_levels (code,name,is_default) values ($1,$2,$3)
         on conflict (code) do update set name = excluded.name returning id`, [code, name, def]);
      levels[code] = l.id;
    }
    // PRD-A wholesale 550 per BOX matches the sample booking in the process flow deck
    const prices = [["PRD-A", 550, 520], ["PRD-B", 380, 360], ["PRD-C", 470, 445]] as const;
    for (const [sku, wholesale, dealer] of prices) {
      for (const [code, price] of [["WHOLESALE", wholesale], ["DEALER", dealer]] as const) {
        await c.query(
          `insert into product_prices (product_id, price_level_id, box_price)
           select p.id, $2, $3 from products p where p.sku = $1 on conflict do nothing`, [sku, levels[code], price]);
      }
    }
    await c.query(
      `insert into customers (code,name,contact_name,area,price_level_id,credit_limit,payment_terms)
       values ('CUS-001','ABC Sari-Sari Store','Maria Lopez','North',$1,50000,'15 days') on conflict (code) do nothing`,
      [levels.WHOLESALE]);

    // D3: a sample route with the sample vehicle and customer
    await c.query(
      `insert into routes (code,name,area,warehouse_id,vehicle_id,driver_name,salesman_name)
       select 'DVO-NORTH-01','Davao North','North',$1,l.id,'R. Santos','M. Cruz' from locations l where l.code = 'TRK-ABC123'
       on conflict (code) do nothing`, [main.id]);
    await c.query(
      `insert into route_stops (route_id, customer_id, seq)
       select r.id, cu.id, 1 from routes r, customers cu where r.code = 'DVO-NORTH-01' and cu.code = 'CUS-001' on conflict do nothing`);
  });
  console.log(`Seeded${demo ? " with sample data" : " (administrator and main warehouse only)"}. Sign in with ${env.SEED_ADMIN_EMAIL}`);
}
main().catch((e) => { console.error(e); process.exit(1); }).finally(() => pool.end());
