const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

/** Used on every printout when the company details in Accounting → Company & tax are empty or still the placeholder. */
export const COMPANY_NAME = "Jakkar Marketing Corporation";
export const COMPANY_ADDRESS = "Oriole Street, Saint Michael Village (Gem Village), Ma'a, Davao City";
const nameOf = (n?: string | null) => (!n || /^jakkar erp$/i.test(n.trim()) ? COMPANY_NAME : n);
const addressOf = (a?: string | null) => (a && a.trim() ? a : COMPANY_ADDRESS);

/** The Jakkar mark as inline SVG, so it prints without loading any file. */
const LOGO = `<svg viewBox="0 0 1003 1095" xmlns="http://www.w3.org/2000/svg" style="height:58px;width:auto;flex:none"><rect width="1003" height="1095" fill="#FFFFFF"/><path fill="#FA0000" fill-rule="evenodd" d="M137 133 L137 964 L866 964 L866 404 L497 919 L359 639 L252 407 L253 404 L472 493 L723 133Z M0 0 L0 1093 L1002 1093 L1002 0Z M91 88 L807 89 L760 161 L486 551 L371 501 L477 632 L490 618 L854 88 L913 90 L913 176 L502 752 L422 665 L505 824 L912 251 L912 1008 L89 1007Z"/></svg>`;
const LH_CSS = ".lh{display:flex;align-items:center;gap:12px}.lh h1{margin:0}.lh .a{color:#555;margin-top:2px}";

/** Letterhead: logo, company name, real address (and TIN when known). Same on every printed page. */
export function letterhead(c: { name?: string | null; address?: string | null; tin?: string | null; extra?: string }) {
  return `<div class="lh">${LOGO}<div><h1>${esc(nameOf(c.name))}</h1><div class="a">${esc(addressOf(c.address))}${c.tin ? ` · TIN ${esc(c.tin)}` : ""}</div>${c.extra ?? ""}</div></div>`;
}

export interface PrintSheet {
  company: { name: string; address?: string; tin?: string };
  title: string; subtitle?: string;
  meta: [string, string][];
  head?: string[]; rows?: (string | number)[][]; numeric?: number[];
  totalLabel?: string; total?: string;
  footer?: string;
}

/** The printable page as HTML, built from data so the app's own screen layout never leaks into the printout. */
export function renderSheet(s: PrintSheet): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(s.title)}</title><style>
    body{font:12px Arial,sans-serif;color:#111;margin:24px}h1{font-size:18px;margin:0}h2{font-size:15px;margin:18px 0 2px}
    .co{border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:8px}.muted{color:#555}${LH_CSS}
    dl{display:grid;grid-template-columns:160px 1fr;gap:3px 12px;margin:10px 0}dt{color:#555}dd{margin:0;font-weight:bold}
    table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #999;padding:5px 7px;text-align:left}th{background:#eee}
    .n{text-align:right}.total{text-align:right;font-size:14px;font-weight:bold;margin-top:10px}.foot{margin-top:28px;color:#555;font-size:10px}
    .sig{display:flex;gap:40px;margin-top:48px}.sig div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}
    </style></head><body>
    <div class="co">${letterhead(s.company)}</div>
    <h2>${esc(s.title)}</h2>${s.subtitle ? `<div class="muted">${esc(s.subtitle)}</div>` : ""}
    <dl>${s.meta.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>
    ${s.head ? `<table><thead><tr>${s.head.map((h, i) => `<th class="${s.numeric?.includes(i) ? "n" : ""}">${esc(h)}</th>`).join("")}</tr></thead><tbody>${
      (s.rows ?? []).map((r) => `<tr>${r.map((c, i) => `<td class="${s.numeric?.includes(i) ? "n" : ""}">${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>` : ""}
    ${s.total ? `<div class="total">${esc(s.totalLabel ?? "Total")}: ${esc(s.total)}</div>` : ""}
    <div class="sig"><div>Prepared by</div><div>Approved by</div><div>Received by</div></div>
    <div class="foot">${esc(s.footer ?? "")} Printed ${new Date().toLocaleString("en-PH")}</div></body></html>`;
}

/** Prints that page from a hidden frame. */
export function printSheet(s: PrintSheet) { printHtml(renderSheet(s)); }

/** Count tags: one bordered tag per item, four to a row. */
export function renderTags(title: string, tags: { sku: string; name: string; where: string; qty: number }[]): string {
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(title)}</title><style>${LH_CSS}
    body{font:12px Arial,sans-serif;margin:16px}h1{font-size:16px}.lh+h1{margin-top:12px}.g{display:grid;grid-template-columns:repeat(2,1fr);gap:10px}
    .t{border:2px solid #111;padding:10px;break-inside:avoid;height:130px}.t b{font-size:14px}.line{border-bottom:1px solid #111;height:22px;margin-top:10px}
    </style></head><body>${letterhead({})}<h1>${esc(title)}</h1><div class="g">${tags.map((t, i) => `<div class="t"><div>Tag ${i + 1} · ${esc(t.where)}</div>
    <b>${esc(t.sku)}</b> ${esc(t.name)}<div>System qty: ${t.qty}</div><div class="line">Counted: </div></div>`).join("")}</div></body></html>`;
}

export function printHtml(html: string) {
  const f = document.createElement("iframe");
  f.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0";
  document.body.appendChild(f);
  const w = f.contentWindow!;
  w.document.open(); w.document.write(html); w.document.close();
  w.onafterprint = () => f.remove();
  setTimeout(() => { w.focus(); w.print(); setTimeout(() => f.remove(), 60_000); }, 150);
}

export interface InvoicePrint {
  company: { legal_name: string; trade_name?: string | null; tin?: string | null; address?: string | null; tax_type: string; atp_no?: string | null; atp_date?: string | null; series_from?: string | null; series_to?: string | null; invoice_footer?: string | null };
  invoice: { invoice_no: string; issued_at: string; due_date: string | null; payment_terms: string | null; vat_type: string; total: number; vatable_sales: number; vat_exempt_sales: number; zero_rated_sales: number; vat_amount: number; bill_to_name: string; bill_to_tin: string | null; bill_to_address: string | null; so_no: string };
  lines: { sku: string; name: string; unit: string; qty: number; unit_price: number; amount: number }[];
}
const money = (n: number) => n.toLocaleString("en-PH", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** A Philippine sales invoice: seller and buyer TIN, itemised lines and the VAT breakdown the BIR expects. */
export function renderInvoice(p: InvoicePrint): string {
  const c = p.company, i = p.invoice, vat = c.tax_type === "VAT";
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(i.invoice_no)}</title><style>${LH_CSS}
    body{font:12px Arial,sans-serif;color:#111;margin:24px}h1{font-size:20px;margin:0}.top{display:flex;justify-content:space-between;border-bottom:2px solid #111;padding-bottom:8px}
    .muted{color:#555}.r{text-align:right}table{width:100%;border-collapse:collapse;margin-top:12px}th,td{border:1px solid #999;padding:5px 7px;text-align:left}th{background:#eee}td.n,th.n{text-align:right}
    .box{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:12px}.box div{border:1px solid #999;padding:8px}.sum{margin-left:auto;width:60%;margin-top:10px}.sum div{display:flex;justify-content:space-between;padding:2px 0}
    .tot{border-top:2px solid #111;font-weight:bold;font-size:14px}.foot{margin-top:22px;font-size:10px;color:#555}.sig{display:flex;gap:40px;margin-top:40px}.sig div{flex:1;border-top:1px solid #111;padding-top:4px;text-align:center}
    </style></head><body>
    <div class="top">${letterhead({ name: c.trade_name || c.legal_name, address: c.address, extra: `${c.trade_name ? `<div>${esc(c.legal_name)}</div>` : ""}<div>${vat ? "VAT Reg. TIN" : "Non-VAT Reg. TIN"}: <b>${esc(c.tin ?? "—")}</b></div>` })}
      <div class="r"><h1>SALES INVOICE</h1><div>No. <b>${esc(i.invoice_no)}</b></div><div>Date: ${new Date(i.issued_at).toLocaleDateString("en-PH", { year: "numeric", month: "long", day: "numeric" })}</div>
      ${i.due_date ? `<div>Due: ${esc(i.due_date)}</div>` : ""}</div></div>
    <div class="box"><div><b>Sold to:</b> ${esc(i.bill_to_name)}<br>TIN: ${esc(i.bill_to_tin ?? "—")}<br>Address: ${esc(i.bill_to_address ?? "—")}</div>
      <div>Terms: ${esc(i.payment_terms ?? "—")}<br>Order ref: ${esc(i.so_no)}</div></div>
    <table><thead><tr><th>Item</th><th>Unit</th><th class="n">Qty</th><th class="n">Unit price</th><th class="n">Amount</th></tr></thead><tbody>
    ${p.lines.map((l) => `<tr><td>${esc(l.name)} <span class="muted">${esc(l.sku)}</span></td><td>${esc(l.unit)}</td><td class="n">${l.qty}</td><td class="n">${money(l.unit_price)}</td><td class="n">${money(l.amount)}</td></tr>`).join("")}</tbody></table>
    <div class="sum">
      ${vat ? `<div><span>VATable sales</span><span>${money(i.vatable_sales)}</span></div><div><span>VAT-exempt sales</span><span>${money(i.vat_exempt_sales)}</span></div>
      <div><span>Zero-rated sales</span><span>${money(i.zero_rated_sales)}</span></div><div><span>Total sales (VAT inclusive)</span><span>${money(i.total)}</span></div>
      <div><span>Add: VAT</span><span>${money(i.vat_amount)}</span></div>` : `<div><span>Total sales</span><span>${money(i.total)}</span></div>`}
      <div class="tot"><span>TOTAL AMOUNT DUE</span><span>PHP ${money(i.total)}</span></div></div>
    <div class="sig"><div>Prepared by</div><div>Received the above in good order — signature over printed name</div></div>
    <div class="foot">${c.atp_no ? `BIR Authority to Print No. ${esc(c.atp_no)}${c.atp_date ? ` dated ${esc(c.atp_date)}` : ""}${c.series_from ? ` · Series ${esc(c.series_from)} to ${esc(c.series_to ?? "")}` : ""}.<br>` : ""}
      ${esc(c.invoice_footer ?? "")} Printed ${new Date().toLocaleString("en-PH")}</div></body></html>`;
}

/** BIR Form 2307 data sheet we issue to a supplier whose tax we withheld, one quarter. */
export function render2307(p: { company: { legal_name: string; tin?: string | null; address?: string | null }; supplier: { name: string; tin: string | null; address: string | null }; year: number; quarter: number; rows: { atc: string; description: string | null; rate: number; month_in_quarter: number; income_payment: number; tax: number }[] }): string {
  const months = [1, 2, 3].map((m) => ((p.quarter - 1) * 3 + m));
  const names = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const by = new Map<string, { atc: string; description: string | null; rate: number; m: number[]; tax: number }>();
  for (const r of p.rows) {
    const e = by.get(r.atc) ?? { atc: r.atc, description: r.description, rate: r.rate, m: [0, 0, 0], tax: 0 };
    e.m[r.month_in_quarter - 1] += r.income_payment; e.tax += r.tax; by.set(r.atc, e);
  }
  const list = [...by.values()];
  return `<!doctype html><html><head><meta charset="utf-8"><title>2307</title><style>${LH_CSS}
    body{font:12px Arial,sans-serif;margin:24px;color:#111}h1{font-size:17px;margin:0}table{width:100%;border-collapse:collapse;margin-top:10px}th,td{border:1px solid #999;padding:5px 7px;text-align:left}th{background:#eee}.n{text-align:right}
    .box{border:1px solid #999;padding:8px;margin-top:10px}.muted{color:#555}</style></head><body>
    ${letterhead({ name: p.company.legal_name, address: p.company.address, tin: p.company.tin })}
    <h1 style="margin-top:14px">Certificate of Creditable Tax Withheld at Source (BIR Form 2307 data)</h1>
    <div class="muted">For the quarter ${p.quarter}, ${p.year} (${names[months[0] - 1]}–${names[months[2] - 1]}). Transcribe onto the official BIR Form 2307 or file through the BIR's eFPS/eBIRForms.</div>
    <div class="box"><b>Payee (supplier):</b> ${esc(p.supplier.name)}<br>TIN: ${esc(p.supplier.tin ?? "—")}<br>Address: ${esc(p.supplier.address ?? "—")}</div>
    <div class="box"><b>Payor (withholding agent):</b> ${esc(nameOf(p.company.legal_name))}<br>TIN: ${esc(p.company.tin ?? "—")}<br>Address: ${esc(addressOf(p.company.address))}</div>
    <table><thead><tr><th>Income payments subject to withholding</th><th>ATC</th><th class="n">${names[months[0] - 1]}</th><th class="n">${names[months[1] - 1]}</th><th class="n">${names[months[2] - 1]}</th><th class="n">Total</th><th class="n">Tax withheld</th></tr></thead><tbody>
    ${list.map((e) => `<tr><td>${esc(e.description ?? "")} (${e.rate}%)</td><td>${esc(e.atc)}</td>${e.m.map((v) => `<td class="n">${money(v)}</td>`).join("")}<td class="n">${money(e.m.reduce((a, b) => a + b, 0))}</td><td class="n">${money(e.tax)}</td></tr>`).join("")}
    <tr><th colspan="6" class="n">Total tax withheld</th><th class="n">${money(list.reduce((s, e) => s + e.tax, 0))}</th></tr></tbody></table>
    <div style="margin-top:40px;display:flex;gap:40px"><div style="flex:1;border-top:1px solid #111;padding-top:4px;text-align:center">Signature of payor / authorized representative</div></div>
    <div class="muted" style="margin-top:20px;font-size:10px">Printed ${new Date().toLocaleString("en-PH")}</div></body></html>`;
}
