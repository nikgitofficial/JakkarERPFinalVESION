"use client";
import { PageHeader } from "@/components/ui";
import { useAuth, type Role } from "@/lib/auth";

const roles: { value: Role; label: string }[] = [
  { value: "admin", label: "Admin" }, { value: "management", label: "Management" }, { value: "sales", label: "Sales" },
  { value: "procurement", label: "Procurement" }, { value: "warehouse", label: "Warehouse" }, { value: "logistics", label: "Logistics" }, { value: "finance", label: "Finance" }, { value: "hr", label: "HR" },
];
type Cell = "A" | "V" | "";
// Mirrors the role checks in the backend routes. A = can change things, V = can only view.
const rows: [string, Record<Role, Cell>][] = [
  ["Dashboard", { admin: "V", management: "V", sales: "V", procurement: "V", warehouse: "V", logistics: "V", finance: "V", hr: "V" }],
  ["Bookings", { admin: "A", management: "A", sales: "A", procurement: "", warehouse: "V", logistics: "V", finance: "V", hr: "" }],
  ["Customers", { admin: "A", management: "V", sales: "A", procurement: "", warehouse: "V", logistics: "V", finance: "V", hr: "" }],
  ["Pricing", { admin: "A", management: "A", sales: "V", procurement: "", warehouse: "V", logistics: "V", finance: "V", hr: "" }],
  ["Routes, Salesmen, Drivers and Helpers", { admin: "A", management: "V", sales: "V", procurement: "", warehouse: "V", logistics: "A", finance: "V", hr: "" }],
  ["Picklist and DR (delivery and invoice)", { admin: "A", management: "V", sales: "V", procurement: "", warehouse: "V", logistics: "A", finance: "V", hr: "" }],
  ["Deliveries", { admin: "A", management: "V", sales: "V", procurement: "", warehouse: "V", logistics: "A", finance: "V", hr: "" }],
  ["Invoices and Receivables", { admin: "V", management: "V", sales: "V", procurement: "", warehouse: "", logistics: "V", finance: "V", hr: "" }],
  ["Payments", { admin: "A", management: "V", sales: "V", procurement: "", warehouse: "", logistics: "A", finance: "A", hr: "" }],
  ["Credit notes", { admin: "A", management: "V", sales: "V", procurement: "", warehouse: "", logistics: "V", finance: "A", hr: "" }],
  ["Returns", { admin: "A", management: "A", sales: "V", procurement: "", warehouse: "A", logistics: "A", finance: "V", hr: "" }],
  ["Reconciliation", { admin: "A", management: "V", sales: "", procurement: "", warehouse: "A", logistics: "A", finance: "A", hr: "" }],
  ["Purchasing", { admin: "A", management: "V", sales: "", procurement: "A", warehouse: "A", logistics: "", finance: "V", hr: "" }],
  ["Suppliers", { admin: "A", management: "V", sales: "", procurement: "A", warehouse: "V", logistics: "", finance: "V", hr: "" }],
  ["Products and stock adjustments", { admin: "A", management: "V", sales: "V", procurement: "V", warehouse: "A", logistics: "V", finance: "V", hr: "" }],
  ["Warehouse and Truck Profile", { admin: "A", management: "V", sales: "V", procurement: "V", warehouse: "A", logistics: "A", finance: "V", hr: "" }],
  ["Other Setup lists (banks, tax, departments…)", { admin: "A", management: "A", sales: "V", procurement: "V", warehouse: "V", logistics: "V", finance: "V", hr: "V" }],
  ["Purchasing documents (requests, returns, memos)", { admin: "A", management: "A", sales: "", procurement: "A", warehouse: "V", logistics: "", finance: "V", hr: "" }],
  ["Sales documents (quotation, orders, pick list)", { admin: "A", management: "A", sales: "A", procurement: "", warehouse: "V", logistics: "V", finance: "V", hr: "" }],
  ["Accounting documents (vouchers, deposits, bank recon)", { admin: "A", management: "A", sales: "", procurement: "", warehouse: "", logistics: "", finance: "A", hr: "" }],
  ["Accounting: journal, statements, tax reports", { admin: "A", management: "V", sales: "", procurement: "", warehouse: "", logistics: "", finance: "A", hr: "" }],
  ["Supplier bills and payments", { admin: "A", management: "V", sales: "", procurement: "V", warehouse: "", logistics: "", finance: "A", hr: "" }],
  ["Company and tax setup, closing the books", { admin: "A", management: "V", sales: "", procurement: "", warehouse: "", logistics: "", finance: "A", hr: "" }],
  ["Post To GL", { admin: "A", management: "", sales: "", procurement: "", warehouse: "", logistics: "", finance: "A", hr: "" }],
  ["Inventory documents (withdrawals, transfer reports)", { admin: "A", management: "A", sales: "", procurement: "", warehouse: "A", logistics: "V", finance: "V", hr: "" }],
  ["Daily Attendance Report", { admin: "A", management: "", sales: "", procurement: "", warehouse: "", logistics: "", finance: "", hr: "" }],
  ["Reports: sales, document register", { admin: "A", management: "V", sales: "", procurement: "", warehouse: "", logistics: "", finance: "V", hr: "" }],
  ["Reports: inventory, ledger, stock card, forecast", { admin: "A", management: "V", sales: "", procurement: "V", warehouse: "V", logistics: "V", finance: "V", hr: "" }],
  ["Reports: purchase analysis", { admin: "A", management: "V", sales: "", procurement: "V", warehouse: "", logistics: "", finance: "V", hr: "" }],
  ["Calendar (own events; everybody's for management)", { admin: "A", management: "A", sales: "A", procurement: "A", warehouse: "A", logistics: "A", finance: "A", hr: "A" }],
  ["Contacts", { admin: "V", management: "V", sales: "V", procurement: "V", warehouse: "V", logistics: "V", finance: "V", hr: "V" }],
  ["CRM pipeline", { admin: "A", management: "A", sales: "A", procurement: "", warehouse: "", logistics: "", finance: "V", hr: "" }],
  ["Inventory overview, count tags, locations", { admin: "V", management: "V", sales: "", procurement: "V", warehouse: "V", logistics: "V", finance: "V", hr: "" }],
  ["Run Scheduler (drafts purchase request)", { admin: "A", management: "A", sales: "", procurement: "A", warehouse: "", logistics: "", finance: "", hr: "" }],
  ["Dashboard sales charts", { admin: "V", management: "V", sales: "V", procurement: "", warehouse: "", logistics: "", finance: "V", hr: "V" }],
  ["HR: employees, attendance, leave, payroll", { admin: "A", management: "V", sales: "", procurement: "", warehouse: "", logistics: "", finance: "", hr: "A" }],
  ["Users, Roles and Audit Log", { admin: "A", management: "", sales: "", procurement: "", warehouse: "", logistics: "", finance: "", hr: "" }],
];

export default function RolesPage() {
  const { can } = useAuth();
  if (!can()) return <p className="panel p-6 text-sm text-ink-soft">Only administrators can see this page.</p>;
  return (
    <>
      <PageHeader title="Roles" subtitle="What each role can do. Set a person's role on the Password And Authority page." />
      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="border-b border-line"><tr>
            <th className="th">Screen</th>{roles.map((r) => <th key={r.value} className="th text-center">{r.label}</th>)}
          </tr></thead>
          <tbody className="divide-y divide-line">
            {rows.map(([name, cells]) => (
              <tr key={name}>
                <td className="td font-bold">{name}</td>
                {roles.map((r) => (
                  <td key={r.value} className="td text-center">
                    {cells[r.value] === "A" ? <span className="rounded bg-logistics/15 px-2 py-0.5 text-xs font-bold text-logistics">Change</span>
                      : cells[r.value] === "V" ? <span className="rounded bg-paper px-2 py-0.5 text-xs text-ink-soft">View</span> : <span className="text-ink-faint">—</span>}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-ink-soft">Change = can add or edit on that screen. For documents, Change also covers approving (Management) and creating (the role that owns the screen). View = can open and read it. — = no access.</p>
    </>
  );
}
