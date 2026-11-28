import { describe, expect, it } from "vitest";
import { api, as, makeUser, pool, uniq } from "../helpers/app";
import { makeWorld, must, stockAt } from "../helpers/world";

describe("route van salesman", () => {
  it("loads a van with a manual picklist, then remittance creates invoices, collects cash and returns the unsold stock", async () => {
    const w = await makeWorld(20); const h = as(w.admin);
    const sm = must(await api().post("/api/crew/salesmen").set(h).send({ code: uniq("SV"), name: "Van Vic", vehicleId: w.vehicleId, kind: "ROUTE_VAN" }), 201, "salesman");
    // a van salesman cannot take bookings
    await api().post("/api/sales/orders").set(h).send({ customerId: w.customerId, salesmanId: sm.id, requestedDate: "2030-01-05", lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] }).then((r) => expect(r.status).toBe(409));

    // picklist: 5 boxes on the van
    const load = must(await api().post("/api/van/loads").set(h).send({ salesmanId: sm.id, warehouseId: w.warehouseId, loadDate: "2030-01-05", lines: [{ productId: w.productId, unit: "BOX", qty: 5 }] }), 201, "load");
    expect(await stockAt(w.productId, w.vehicleId)).toBe(600); expect(await stockAt(w.productId, w.warehouseId)).toBe(1800);
    const pl = must(await api().get(`/api/van/picklist?date=2030-01-05&salesmanId=${sm.id}`).set(h), 200, "picklist");
    expect(pl.loads).toHaveLength(1); expect(pl.loads[0].items[0].qty_pcs).toBe(600);                  // shows on the logistics picklist
    await api().post("/api/van/loads").set(h).send({ salesmanId: sm.id, warehouseId: w.warehouseId, loadDate: "2030-01-05", lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] }).then((r) => expect(r.status).toBe(409)); // one open load at a time

    // too much sold is refused
    await api().post(`/api/van/loads/${load.id}/remit`).set(h).send({ cashReceived: 0, sales: [{ customerId: w.customerId, paymentType: "CASH", lines: [{ productId: w.productId, unit: "BOX", qty: 6 }] }] }).then((r) => expect(r.status).toBe(409));
    expect(await stockAt(w.productId, w.vehicleId)).toBe(600);                                                                 // rolled back

    // an empty remittance, or a sale with no amount, is refused
    await api().post(`/api/van/loads/${load.id}/remit`).set(h).send({ cashReceived: 0, sales: [] }).then((x) => expect(x.status).toBe(400));
    await api().post(`/api/van/loads/${load.id}/remit`).set(h).send({ cashReceived: 0, sales: [{ customerId: w.customerId, paymentType: "CASH", lines: [{ productId: w.productId, unit: "BOX", qty: 1, unitPrice: 0 }] }] }).then((x) => expect(x.status).toBe(400));
    expect(await stockAt(w.productId, w.vehicleId)).toBe(600);
    // remit: 2 boxes cash (1200) + 1 box on credit (600); 2 boxes unsold; handed in 1150 (50 short)
    const r = must(await api().post(`/api/van/loads/${load.id}/remit`).set(h).send({ cashReceived: 1150, notes: "short 50",
      sales: [{ customerId: w.customerId, paymentType: "CASH", invoiceNo: `BK-${w.sku}`, lines: [{ productId: w.productId, unit: "BOX", qty: 2 }] }, { customerId: w.customerId, paymentType: "CREDIT", lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] }] }), 201, "remit");
    expect(r.invoices).toHaveLength(2); expect(r.expectedCash).toBe(1200); expect(r.variance).toBe(-50); expect(r.soldPcs).toBe(360); expect(r.returnedPcs).toBe(240);
    expect(await stockAt(w.productId, w.vehicleId)).toBe(0); expect(await stockAt(w.productId, w.warehouseId)).toBe(1800 + 240);

    const inv = must(await api().get(`/api/invoices/${r.invoices[0].id}`).set(h), 200, "invoice");
    expect(inv.invoice.invoice_no).toBe(`BK-${w.sku}`);                                                 // number from the salesman's booklet
    const all = must(await api().get("/api/van/picklists?type=VAN&search=" + load.load_no).set(h), 200, "all picklists");
    expect(all.items).toHaveLength(1); expect(all.items[0].invoices).toHaveLength(2); expect(all.items[0].invoiced_total).toBe(1800);
    expect(must(await api().get("/api/van/picklists").set(h), 200, "mixed").items.some((x: any) => x.type === "VAN")).toBe(true);
    expect(inv.invoice.status).toBe("PAID"); expect(inv.invoice.total).toBe(1200); expect(inv.invoice.remit_no).toBe(r.remit_no);
    const cr = must(await api().get(`/api/invoices/${r.invoices[1].id}`).set(h), 200, "credit invoice");
    expect(cr.invoice.status).toBe("OPEN"); expect(cr.invoice.due_date).not.toBeNull();
    const list = must(await api().get("/api/invoices?limit=100").set(h), 200, "list");
    expect(list.items.filter((i: any) => i.van_sale).length).toBeGreaterThanOrEqual(2);

    // invoices are in the books and the journals balance
    const { rows: [j] } = await pool.query("select count(*)::int as n, coalesce(sum(debit),0) as d, coalesce(sum(credit),0) as c from journal_lines l join journal_entries e on e.id = l.entry_id where e.source_type = 'INVOICE' and e.source_id = any($1::uuid[])", [r.invoices.map((x: any) => x.id)]);
    expect(j.n).toBeGreaterThan(0); expect(Number(j.d)).toBeCloseTo(Number(j.c), 2);

    // the load is closed
    await api().post(`/api/van/loads/${load.id}/remit`).set(h).send({ cashReceived: 0, sales: [], confirmNoSales: true }).then((x) => expect(x.status).toBe(409));
    const d = must(await api().get(`/api/van/loads/${load.id}`).set(h), 200, "detail");
    expect(d.load.status).toBe("REMITTED"); expect(d.lines[0].sold_pcs).toBe(360); expect(d.invoices).toHaveLength(2);
  });

  it("a load can be cancelled before remittance, and only booking salesmen can be loaded wrongly refused", async () => {
    const w = await makeWorld(10); const h = as(w.admin);
    const van = must(await api().post("/api/crew/salesmen").set(h).send({ code: uniq("SV"), name: "Van Two", vehicleId: w.vehicleId, kind: "ROUTE_VAN" }), 201, "salesman");
    const booking = must(await api().post("/api/crew/salesmen").set(h).send({ code: uniq("SB"), name: "Booker" }), 201, "booking");
    await api().post("/api/van/loads").set(h).send({ salesmanId: booking.id, warehouseId: w.warehouseId, loadDate: "2030-01-06", lines: [{ productId: w.productId, unit: "BOX", qty: 1 }] }).then((r) => expect(r.status).toBe(409));
    const load = must(await api().post("/api/van/loads").set(h).send({ salesmanId: van.id, warehouseId: w.warehouseId, loadDate: "2030-01-06", lines: [{ productId: w.productId, unit: "PACK", qty: 3 }] }), 201, "load");
    expect(await stockAt(w.productId, w.vehicleId)).toBe(30);
    must(await api().post(`/api/van/loads/${load.id}/cancel`).set(h), 200, "cancel");
    expect(await stockAt(w.productId, w.vehicleId)).toBe(0); expect(await stockAt(w.productId, w.warehouseId)).toBe(1200);
    const hr = await makeUser("hr");
    await api().get("/api/van/loads").set(as(hr)).then((r) => expect(r.status).toBe(403));
  });
});

describe("minimum wage", () => {
  it("is stored once and can be pushed to minimum-wage employees", async () => {
    const hr = await makeUser("hr");
    must(await api().put("/api/hr/minimum-wage").set(as(hr)).send({ daily: 695, applyToEmployees: false }), 200, "set");
    expect(must(await api().get("/api/hr/minimum-wage").set(as(hr)), 200, "get").daily).toBe(695);
    await api().put("/api/hr/minimum-wage").set(as(hr)).send({ daily: 0 }).then((r) => expect(r.status).toBe(400));
    const e = must(await api().post("/api/hr/employees").set(as(hr)).send({ lastName: "Wage", firstName: "Wes", birthdate: "1990-01-01", sex: "MALE", dateHired: "2026-01-05", payType: "DAILY", basicRate: 600, minimumWageEarner: true, payFrequency: "WEEKLY" }), 201, "employee");
    const r = must(await api().put("/api/hr/minimum-wage").set(as(hr)).send({ daily: 710, applyToEmployees: true }), 200, "apply");
    expect(r.updated).toBeGreaterThanOrEqual(1);
    const { rows: [row] } = await pool.query("select basic_rate::float8 as r from employees where id = $1", [e.id]);
    expect(row.r).toBe(710);
    const { rows: [h] } = await pool.query("select count(*)::int as n from employee_rate_history where employee_id = $1 and reason = 'New minimum wage'", [e.id]);
    expect(h.n).toBe(1);
    const mgmt = await makeUser("management");
    await api().put("/api/hr/minimum-wage").set(as(mgmt)).send({ daily: 700 }).then((r) => expect(r.status).toBe(403));
  });
});
