import type { Role } from "../middleware/auth";

export type FieldType = "text" | "number" | "date" | "select";
export type LookupSource = "banks" | "department" | "warehouse" | "suppliers" | "customers";
export interface DocField { key: string; label: string; type?: FieldType; options?: string[]; max?: number; required?: boolean; source?: LookupSource }
export type LineTotal = { sum: string } | { product: [string, string] } | null;

export interface DocType {
  label: string;
  group: "purchasing" | "sales" | "accounting" | "inventory" | "admin";
  blurb: string;
  prefix: string;
  party: { label: string; source?: LookupSource } | null;
  convertTo?: string[];                // document types this one can be turned into once approved
  fields: DocField[];                  // extra header fields, stored in details
  lines: DocField[] | null;            // line columns; null = no lines
  lineTotal: LineTotal;                // how the lines add up to the document amount
  amount: "manual" | "lines" | "none";
  balanced?: [string, string];         // two line columns whose totals must be equal (journal voucher)
  view: Role[]; write: Role[]; approve: Role[]; post: Role[];
}

const num = (key: string, label: string): DocField => ({ key, label, type: "number" });
const txt = (key: string, label: string, max = 200): DocField => ({ key, label, max });
const date = (key: string, label: string): DocField => ({ key, label, type: "date" });

const groups = {
  purchasing: { view: ["procurement", "warehouse", "finance", "management"], write: ["procurement"], approve: ["management"], post: [] },
  sales: { view: ["sales", "management", "finance", "logistics", "warehouse"], write: ["sales"], approve: ["management"], post: [] },
  accounting: { view: ["finance", "management"], write: ["finance"], approve: ["management"], post: ["finance"] },
  inventory: { view: ["warehouse", "logistics", "management", "finance"], write: ["warehouse"], approve: ["management"], post: [] },
  admin: { view: [], write: [], approve: [], post: [] }, // administrators only
} satisfies Record<string, Pick<DocType, "view" | "write" | "approve" | "post">>;

const items: DocField[] = [txt("description", "Item"), txt("unit", "Unit", 20), num("qty", "Qty"), num("unit_price", "Unit price")];
const itemsNoPrice: DocField[] = [txt("description", "Item"), txt("unit", "Unit", 20), num("qty", "Qty")];
const priced = { lineTotal: { product: ["qty", "unit_price"] } as LineTotal, amount: "lines" as const };
const unpriced = { lineTotal: null as LineTotal, amount: "none" as const };
const manual = { lines: null, lineTotal: null as LineTotal, amount: "manual" as const };

/** Every document screen is described here; the screens, forms and rules are generated from it. */
export const DOC_TYPES: Record<string, DocType> = {
  // Purchasing
  "purchase-request": { convertTo: ["non-trade-purchases", "trade-purchases"],  label: "Purchase Request", group: "purchasing", prefix: "PR", blurb: "Ask for items to be bought. Management approves the request before it becomes a purchase order.", party: { label: "Requested by" },
    fields: [date("needed_by", "Needed by"), { ...txt("department", "Department", 80), source: "department" }], lines: items, ...priced, ...groups.purchasing },
  "non-trade-purchases": { label: "Non Trade Purchases", group: "purchasing", prefix: "NTP", blurb: "Purchases of supplies and services that aren't goods for resale.", party: { label: "Supplier", source: "suppliers" },
    fields: [txt("invoice_no", "Supplier invoice no.", 40), date("due_date", "Due date")], lines: items, ...priced, ...groups.purchasing },
  "trade-purchases": { label: "Trade Purchases", group: "purchasing", prefix: "TP", blurb: "Supplier invoices for goods bought for resale. Receive the goods through Purchase Order.", party: { label: "Supplier", source: "suppliers" },
    fields: [txt("invoice_no", "Supplier invoice no.", 40), txt("po_no", "PO number", 40), date("due_date", "Due date")], lines: items, ...priced, ...groups.purchasing },
  "vendor-item-return": { label: "Vendor Item Return", group: "purchasing", prefix: "VR", blurb: "Goods sent back to a supplier.", party: { label: "Supplier", source: "suppliers" },
    fields: [txt("ref_no", "Receipt or invoice no.", 40), txt("reason", "Reason", 200)], lines: items, ...priced, ...groups.purchasing },
  "purchasing-memo": { label: "Debit / Credit Memo (Purchasing)", group: "purchasing", prefix: "PM", blurb: "Adjusts what you owe a supplier. A debit memo reduces it and a credit memo increases it.", party: { label: "Supplier", source: "suppliers" },
    fields: [{ key: "memo_type", label: "Memo type", type: "select", options: ["Debit", "Credit"], required: true }, txt("reason", "Reason", 200)], lines: [txt("description", "Description"), num("amount", "Amount")], lineTotal: { sum: "amount" }, amount: "lines", ...groups.purchasing },
  // Sales
  "customer-order": { convertTo: ["so-from-bso", "pick-list"],  label: "Customer Order", group: "sales", prefix: "CO", blurb: "An order as the customer placed it, before it is booked.", party: { label: "Customer", source: "customers" },
    fields: [txt("customer_po_no", "Customer PO no.", 40), date("delivery_date", "Delivery date")], lines: items, ...priced, ...groups.sales },
  "so-from-bso": { convertTo: ["pick-list"],  label: "Create SO From BSO", group: "sales", prefix: "SO", blurb: "A sales order created from an approved booking sales order.", party: { label: "Customer", source: "customers" },
    fields: [txt("bso_no", "Booking no.", 40), date("delivery_date", "Delivery date")], lines: items, ...priced, ...groups.sales },
  quotation: { convertTo: ["customer-order"],  label: "Quotation", group: "sales", prefix: "QT", blurb: "A price offer to a customer.", party: { label: "Customer", source: "customers" },
    fields: [date("valid_until", "Valid until"), txt("terms", "Terms", 120)], lines: items, ...priced, ...groups.sales },
  "pick-list": { label: "Pick List", group: "sales", prefix: "PL", blurb: "What the warehouse picks for an order.", party: { label: "Customer", source: "customers" },
    fields: [txt("so_no", "Sales order no.", 40), { ...txt("warehouse", "Warehouse", 60), source: "warehouse" }], lines: itemsNoPrice, ...unpriced, ...groups.sales },
  // Accounting
  "bank-recon": { label: "Bank Recon", group: "accounting", prefix: "BR", blurb: "Compare the bank statement to your books for one account.", party: { label: "Bank", source: "banks" },
    fields: [date("statement_date", "Statement date"), num("statement_balance", "Statement balance"), num("book_balance", "Book balance")], ...manual, amount: "none", ...groups.accounting },
  deposit: { label: "Deposit", group: "accounting", prefix: "DP", blurb: "Cash and checks deposited to the bank.", party: { label: "Bank", source: "banks" },
    fields: [txt("slip_no", "Deposit slip no.", 40)], ...manual, ...groups.accounting },
  "request-for-payment": { convertTo: ["check-voucher"],  label: "Request For Payment", group: "accounting", prefix: "RFP", blurb: "A request to pay a supplier or someone else. Management approves it.", party: { label: "Payee" },
    fields: [txt("payment_for", "Payment for", 200), date("due_date", "Due date")], ...manual, ...groups.accounting },
  "check-voucher": { label: "Check Voucher", group: "accounting", prefix: "CV", blurb: "A check issued to pay someone.", party: { label: "Payee" },
    fields: [{ ...txt("bank", "Bank", 60), source: "banks" }, txt("check_no", "Check no.", 30), date("check_date", "Check date")], ...manual, ...groups.accounting },
  "journal-voucher": { label: "Journal Voucher", group: "accounting", prefix: "JV", blurb: "A manual accounting entry. Debits must equal credits.", party: null,
    fields: [txt("particulars", "Particulars", 200)], lines: [txt("account", "Account", 80), txt("description", "Description"), num("debit", "Debit"), num("credit", "Credit")],
    lineTotal: { sum: "debit" }, amount: "lines", balanced: ["debit", "credit"], ...groups.accounting },
  "petty-cash": { label: "Petty Cash", group: "accounting", prefix: "PC", blurb: "Small expenses paid from the petty cash fund.", party: { label: "Custodian" },
    fields: [txt("purpose", "Purpose", 200)], lines: [txt("description", "Description"), num("amount", "Amount")], lineTotal: { sum: "amount" }, amount: "lines", ...groups.accounting },
  "check-on-hand": { convertTo: ["deposit"],  label: "Check On Hand", group: "accounting", prefix: "COH", blurb: "Checks received from customers that haven't been deposited yet.", party: { label: "Received from" },
    fields: [{ ...txt("bank", "Bank", 60), source: "banks" }, txt("check_no", "Check no.", 30), date("check_date", "Check date")], ...manual, ...groups.accounting },
  "check-clearing": { label: "Check Clearing", group: "accounting", prefix: "CC", blurb: "Record that a check cleared the bank.", party: { label: "Bank", source: "banks" },
    fields: [txt("check_no", "Check no.", 30), date("clearing_date", "Clearing date")], ...manual, ...groups.accounting },
  // Inventory
  "materials-withdrawal": { label: "Materials Withdrawal", group: "inventory", prefix: "MW", blurb: "Materials taken out of the warehouse for use. This records the paperwork; stock changes are made on Stock on hand.", party: { label: "Withdrawn by" },
    fields: [{ ...txt("warehouse", "Warehouse", 60), source: "warehouse" }, txt("purpose", "Purpose", 200)], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  "stock-transfer-delivery-report": { convertTo: ["stock-transfer-receiving-report"],  label: "Stock Transfer Delivery Report", group: "inventory", prefix: "STD", blurb: "Proof that transferred stock left the sending warehouse.", party: null,
    fields: [{ ...txt("from_warehouse", "From warehouse", 60), source: "warehouse" }, { ...txt("to_warehouse", "To warehouse", 60), source: "warehouse" }, txt("transfer_no", "Transfer no.", 40)], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  "stock-transfer-receiving-report": { label: "Stock Transfer Receiving Report", group: "inventory", prefix: "STR", blurb: "Proof that transferred stock arrived at the receiving warehouse.", party: { label: "Received by" },
    fields: [{ ...txt("from_warehouse", "From warehouse", 60), source: "warehouse" }, { ...txt("to_warehouse", "To warehouse", 60), source: "warehouse" }, txt("transfer_no", "Transfer no.", 40)], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  "request-for-stock-withdrawal": { label: "Request For Stock Withdrawal", group: "inventory", prefix: "RSW", blurb: "A request to take stock out of the warehouse. Management approves it.", party: { label: "Requested by" },
    fields: [{ ...txt("warehouse", "Warehouse", 60), source: "warehouse" }, txt("purpose", "Purpose", 200)], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  // Odoo-style apps (records only: they don't move stock or post to the books)
  "request-for-quotation": { convertTo: ["trade-purchases"], label: "Request For Quotation", group: "purchasing", prefix: "RFQ", blurb: "Ask a supplier for a price before ordering.", party: { label: "Vendor", source: "suppliers" },
    fields: [date("reply_by", "Reply by"), txt("terms", "Terms", 120)], lines: items, ...priced, ...groups.purchasing },
  "orders-to-upsell": { label: "Orders To Upsell", group: "sales", prefix: "UP", blurb: "Orders where the customer could be offered more.", party: { label: "Customer", source: "customers" },
    fields: [txt("order_no", "Order no.", 40), txt("suggestion", "What to offer", 200)], lines: items, ...priced, ...groups.sales },
  "route-picking-list": { label: "Route Picking List", group: "inventory", prefix: "RPL", blurb: "What to pick for every stop on a route.", party: null,
    fields: [txt("route", "Route", 60), { ...txt("warehouse", "Warehouse", 60), source: "warehouse" }, date("delivery_date", "Delivery date")], lines: [txt("customer", "Customer", 80), ...itemsNoPrice], ...unpriced, ...groups.inventory },
  "picking-transmittal": { label: "Picking Transmittal", group: "inventory", prefix: "PT", blurb: "Hands picked goods from the pickers to loading.", party: { label: "Received by" },
    fields: [txt("pick_list_no", "Pick list no.", 40), { ...txt("warehouse", "Warehouse", 60), source: "warehouse" }], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  "inventory-count-tags": { label: "Inventory Count Tags", group: "inventory", prefix: "ICT", blurb: "Count tags issued for a stock count. Use Print Count Tags to print blank tags for a warehouse.", party: { label: "Counted by" },
    fields: [{ ...txt("warehouse", "Warehouse", 60), source: "warehouse" }, date("count_date", "Count date")], lines: [txt("tag_no", "Tag no.", 20), txt("description", "Item"), num("counted_qty", "Counted qty")], ...unpriced, ...groups.inventory },
  scrap: { label: "Scrap", group: "inventory", prefix: "SCR", blurb: "Items scrapped. To take them off the stock count, also post a Write-off on the Inventory page.", party: { label: "Reported by" },
    fields: [{ ...txt("warehouse", "Warehouse", 60), source: "warehouse" }, txt("reason", "Reason", 200)], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  "lot-serial": { label: "Lot / Serial Numbers", group: "inventory", prefix: "LOT", blurb: "Lot and serial numbers with their expiry dates.", party: null,
    fields: [], lines: [txt("description", "Item"), txt("lot_no", "Lot / serial no.", 40), date("expiry", "Expiry date"), num("qty", "Qty")], ...unpriced, ...groups.inventory },
  "bill-of-materials": { label: "Bill Of Materials", group: "inventory", prefix: "BOM", blurb: "What goes into one unit of a made product.", party: null,
    fields: [txt("product", "Finished product", 120), num("output_qty", "Makes (qty)")], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  "manufacturing-order": { label: "Manufacturing Order", group: "inventory", prefix: "MO", blurb: "An order to make a product from its materials. This records the paperwork; it doesn't move stock.", party: { label: "Responsible" },
    fields: [txt("product", "Product to make", 120), num("qty", "Qty to make"), date("scheduled_date", "Scheduled date"), txt("bom_no", "Bill of materials no.", 40)], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  "unbuild-order": { label: "Unbuild Order", group: "inventory", prefix: "UB", blurb: "Breaks a made product back into its materials.", party: { label: "Responsible" },
    fields: [txt("product", "Product", 120), num("qty", "Qty"), txt("mo_no", "Manufacturing order no.", 40)], lines: itemsNoPrice, ...unpriced, ...groups.inventory },
  // Admin
  "daily-attendance": { label: "Daily Attendance Report", group: "admin", prefix: "ATT", blurb: "Who was in on a given day.", party: null,
    fields: [], lines: [txt("employee", "Employee", 80), txt("time_in", "Time in", 10), txt("time_out", "Time out", 10), txt("remarks", "Remarks", 120)], ...unpriced, ...groups.admin },
};
