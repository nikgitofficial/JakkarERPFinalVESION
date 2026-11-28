import type { PoolClient } from "pg";
import { Unit, pcsPerUnit } from "../lib/units";
import { audit } from "./audit";

type User = { id: string; name: string };

export interface Candidate {
  product_id: string; sku: string; name: string; pcs_per_pack: number; packs_per_box: number; cost_price: number;
  on_hand_pcs: number; on_order_pcs: number; needed_pcs: number; supplier_id: string | null; supplier_name: string | null;
  last_unit: Unit | null; last_price: number | null;
}

/**
 * Products at or under their reorder level (warehouse stock plus what is already on order), that are not already on an open RFQ.
 * The vendor and price are the ones used on the latest order of that product.
 */
export async function replenishmentCandidates(c: PoolClient): Promise<Candidate[]> {
  const { rows } = await c.query(
    `with oh as (select b.product_id, sum(b.qty_pcs)::int as qty from stock_balances b join locations l on l.id = b.location_id and l.type = 'WAREHOUSE' group by b.product_id),
          oo as (select l.product_id, sum(l.qty_pcs - l.received_pcs)::int as qty from purchase_order_lines l join purchase_orders o on o.id = l.po_id
                  where o.status in ('ORDERED','PARTIAL') group by l.product_id),
          rfq as (select distinct l.product_id from purchase_order_lines l join purchase_orders o on o.id = l.po_id where o.status in ('DRAFT','SENT')),
          lp as (select distinct on (l.product_id) l.product_id, o.supplier_id, s.name as supplier_name, l.unit, l.unit_price::float8 as unit_price
                   from purchase_order_lines l join purchase_orders o on o.id = l.po_id join suppliers s on s.id = o.supplier_id
                  where o.status not in ('DRAFT','SENT','CANCELLED') and s.is_active order by l.product_id, o.created_at desc)
     select p.id as product_id, p.sku, p.name, p.pcs_per_pack, p.packs_per_box, p.cost_price::float8 as cost_price,
            coalesce(oh.qty,0) as on_hand_pcs, coalesce(oo.qty,0) as on_order_pcs,
            greatest(p.reorder_level_pcs * 2 - coalesce(oh.qty,0) - coalesce(oo.qty,0), 1)::int as needed_pcs,
            lp.supplier_id, lp.supplier_name, lp.unit as last_unit, lp.unit_price as last_price
       from products p left join oh on oh.product_id = p.id left join oo on oo.product_id = p.id left join lp on lp.product_id = p.id
      where p.is_active and p.reorder_level_pcs > 0 and coalesce(oh.qty,0) + coalesce(oo.qty,0) <= p.reorder_level_pcs
        and p.id not in (select product_id from rfq)
      order by p.name`);
  return rows as Candidate[];
}

/** The warehouse that receives scheduled purchases: the one holding the most stock. */
export async function mainWarehouseId(c: PoolClient): Promise<string | null> {
  const { rows: [w] } = await c.query(
    `select l.id from locations l left join stock_balances b on b.location_id = l.id where l.type = 'WAREHOUSE' and l.is_active
      group by l.id order by coalesce(sum(b.qty_pcs),0) desc, l.name limit 1`);
  return w?.id ?? null;
}

/** One draft RFQ per vendor. Quantity is rounded up to whole units of the unit last ordered. */
export async function createScheduledRfqs(c: PoolClient, user: User, items: Candidate[], locationId: string) {
  const bySupplier = new Map<string, Candidate[]>();
  for (const i of items) { if (i.supplier_id) bySupplier.set(i.supplier_id, [...(bySupplier.get(i.supplier_id) ?? []), i]); }
  const made: { id: string; po_no: string; supplier_name: string; items: number }[] = [];
  for (const [supplierId, list] of bySupplier) {
    const { rows: [po] } = await c.query(
      `insert into purchase_orders (supplier_id, location_id, notes, status, created_by) values ($1,$2,'Created by Run Scheduler from low stock','DRAFT',$3) returning id, po_no`,
      [supplierId, locationId, user.id]);
    for (const i of list) {
      const unit = (i.last_unit ?? "BOX") as Unit;
      const per = pcsPerUnit(i, unit);
      const qty = Math.max(Math.ceil(i.needed_pcs / per), 1);
      const price = i.last_price ?? Math.round(i.cost_price * (per / pcsPerUnit(i, "BOX")) * 100) / 100;
      await c.query(
        `insert into purchase_order_lines (po_id, product_id, unit, qty, pcs_per_unit, qty_pcs, unit_price) values ($1,$2,$3,$4,$5,$6,$7)`,
        [po.id, i.product_id, unit, qty, per, qty * per, price]);
    }
    await audit(c, { user, action: "purchase.rfq_scheduled", entityType: "purchase_order", entityId: po.id, summary: `${po.po_no} drafted by the scheduler (${list.length} items)` });
    made.push({ id: po.id, po_no: po.po_no, supplier_name: list[0].supplier_name!, items: list.length });
  }
  return made;
}
