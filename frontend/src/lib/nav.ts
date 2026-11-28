import { Boxes, CalendarDays, Cog, Contact, Factory, Landmark, Settings, ShoppingBasket, Target, TrendingUp, Truck, UserCog, Users, type LucideIcon } from "lucide-react";
import type { Role } from "./auth";

/** "section" starts a small heading in the sidebar (Operations, Reporting ...) from this item down to the next heading. */
export interface NavItem { label: string; href?: string; roles?: readonly Role[]; section?: string }
/** direct: the group is a single link (Calendar, Contacts) rather than a folder. */
export interface NavGroup { key: string; label: string; icon: LucideIcon; tone: string; items: NavItem[]; direct?: boolean }

export const slugify = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
/** Screens that are not built yet open a "coming soon" page. */
export const itemHref = (i: NavItem) => i.href ?? `/soon/${slugify(i.label)}`;
export const isSoon = (i: NavItem) => !i.href;

const buying: readonly Role[] = ["procurement", "warehouse", "finance", "management"];
const selling: readonly Role[] = ["sales", "management", "finance", "logistics", "warehouse"];
const moving: readonly Role[] = ["logistics", "sales", "management", "warehouse", "finance"];
const collecting: readonly Role[] = ["finance", "management", "sales", "logistics"];
const returning: readonly Role[] = ["warehouse", "logistics", "finance", "management", "sales"];
const reconciling: readonly Role[] = ["logistics", "finance", "warehouse", "management"];
const adminOnly: readonly Role[] = []; // an empty list means administrators only
const accounting: readonly Role[] = ["finance", "management"];
const inventoryDocs: readonly Role[] = ["warehouse", "logistics", "management", "finance"];
const stockView: readonly Role[] = ["warehouse", "logistics", "management", "finance", "procurement"];
const hrRoles: readonly Role[] = ["hr", "management"];
const crmRoles: readonly Role[] = ["sales", "management", "finance"];
const addressBook: readonly Role[] = ["sales", "procurement", "finance", "management", "logistics", "warehouse"];

export const navGroups: NavGroup[] = [
  { key: "calendar", label: "Calendar", icon: CalendarDays, tone: "text-teal", direct: true, items: [{ label: "Calendar", href: "/calendar" }] },
  { key: "contacts", label: "Contacts", icon: Contact, tone: "text-teal", direct: true, items: [{ label: "Contacts", href: "/contacts", roles: addressBook }] },
  { key: "crm", label: "CRM", icon: Target, tone: "text-logistics", items: [
    { label: "My Pipeline", href: "/crm?mine=true", roles: crmRoles, section: "Sales" },
    { label: "Pipeline", href: "/crm", roles: crmRoles },
    { label: "Quotations", href: "/docs/quotation", roles: selling },
    { label: "Customers", href: "/customers", roles: selling },
    { label: "Pipeline Analysis", href: "/reports?report=crm", roles: crmRoles, section: "Reporting" },
    { label: "Sales Teams", href: "/setup/sales-teams", section: "Configuration" },
    { label: "Tags", href: "/setup/tags" },
  ] },
  { key: "hr", label: "HR", icon: Users, tone: "text-teal", items: [
    { label: "HR Dashboard", href: "/hr/dashboard", roles: hrRoles, section: "People" },
    { label: "Employees (201 File)", href: "/hr/employees", roles: hrRoles },
    { label: "Add Employee", href: "/hr/new-employee", roles: ["hr"] },
    { label: "Attendance", href: "/hr/attendance", roles: hrRoles, section: "Time and payroll" },
    { label: "Leave", href: "/hr/leave", roles: hrRoles },
    { label: "Time Logs (Photos)", href: "/hr/time-logs", roles: hrRoles },
    { label: "Time Clock Phones", href: "/hr/timeclock", roles: hrRoles },
    { label: "Payroll", href: "/hr/payroll", roles: hrRoles },
    { label: "Minimum Wage", href: "/hr/minimum-wage", roles: hrRoles },
    { label: "13th Month & Final Pay", href: "/hr/special-pay", roles: [...hrRoles, "finance"] },
    { label: "Holidays", href: "/hr/holidays", roles: hrRoles },
    { label: "Departments", href: "/setup/department", roles: hrRoles, section: "Configuration" },
    { label: "Positions", href: "/setup/position", roles: hrRoles },
    { label: "Branches", href: "/setup/branches", roles: hrRoles },
  ] },
  { key: "admin", label: "Admin", icon: UserCog, tone: "text-finance", items: [
    { label: "Daily Attendance Report", href: "/docs/daily-attendance", roles: adminOnly },
    { label: "Password And Authority", href: "/users", roles: adminOnly },
    { label: "Roles", href: "/roles", roles: adminOnly },
    { label: "Audit Log", href: "/audit", roles: adminOnly },
    { label: "System Errors", href: "/system-errors", roles: adminOnly },
  ] },
  { key: "setup", label: "Setup", icon: Settings, tone: "text-warehouse", items: [
    { label: "Banks", href: "/setup/banks" },
    { label: "Chart Of Account", href: "/setup/chart-of-account" },
    { label: "Department", href: "/setup/department" },
    { label: "Profit Center", href: "/setup/profit-center" },
    { label: "Stock Items", href: "/products" },
    { label: "Subsidiary", href: "/setup/subsidiary" },
    { label: "Units", href: "/setup/units" },
    { label: "Warehouse", href: "/setup/warehouse" },
    { label: "Account Group", href: "/setup/account-group" },
    { label: "Expense Profile", href: "/setup/expense-profile" },
    { label: "Major Description", href: "/setup/major-description" },
    { label: "Tax Profile", href: "/setup/tax-profile" },
    { label: "Create Navigation", href: "/setup/create-navigation" },
    { label: "Delivered To", href: "/setup/delivered-to" },
    { label: "Default", href: "/setup/default" },
    { label: "Area Or Location", href: "/setup/area-or-location" },
    { label: "Price Lookup", href: "/pricing", roles: selling },
    { label: "Truck Profile", href: "/setup/truck-profile" },
    { label: "Salesmen", href: "/crew/salesmen", roles: moving },
    { label: "Van Sales", href: "/van-sales", roles: moving },
    { label: "Drivers", href: "/crew/drivers", roles: moving },
    { label: "Helpers", href: "/crew/helpers", roles: moving },
    { label: "Industry Type", href: "/setup/industry-type" },
    { label: "Sub Account Claim", href: "/setup/sub-account-claim" },
    { label: "Routes", href: "/routes", roles: moving },
    { label: "Branches", href: "/setup/branches" },
  ] },
  { key: "purchasing", label: "Purchasing", icon: ShoppingBasket, tone: "text-procure", items: [
    { label: "PO Approval", href: "/purchasing?view=po", roles: buying },
    { label: "Debit / Credit Memo (Purchasing)", href: "/docs/purchasing-memo", roles: buying },
    { label: "Non Trade Purchases", href: "/docs/non-trade-purchases", roles: buying },
    { label: "Purchase Order", href: "/purchasing?view=po", roles: buying },
    { label: "Vendor Item Return", href: "/purchasing/returns", roles: buying },
    { label: "Trade Purchases", href: "/docs/trade-purchases", roles: buying },
    { label: "Purchase Request", href: "/docs/purchase-request", roles: buying },
    { label: "Purchase Request Approval", href: "/docs/purchase-request?status=DRAFT", roles: ["management"] },
    { label: "Reorder Point", href: "/reorder-point", roles: buying },
    { label: "Suppliers", href: "/suppliers", roles: buying },
    { label: "Request For Quotation", href: "/purchasing?view=rfq", roles: buying },
    { label: "Purchase Analysis", href: "/reports?report=purchase", roles: ["procurement", "management", "finance"], section: "Reporting" },
    { label: "Vendor Pricelists", href: "/setup/vendor-pricelist", section: "Configuration" },
  ] },
  { key: "sales", label: "Sales", icon: TrendingUp, tone: "text-logistics", items: [
    { label: "Debit / Credit Memo", href: "/credit-notes", roles: collecting },
    { label: "Customer Stock Return", href: "/returns", roles: returning },
    { label: "Sales Invoicing", href: "/invoices", roles: collecting },
    { label: "Customer Order", href: "/docs/customer-order", roles: selling },
    { label: "Customer Payment", href: "/payments", roles: collecting },
    { label: "Booking Sales Order", href: "/sales", roles: selling },
    { label: "Create SO From BSO", href: "/docs/so-from-bso", roles: selling },
    { label: "Quotation", href: "/docs/quotation", roles: selling },
    { label: "Statement Of Account", href: "/receivables", roles: collecting },
    { label: "Pick List", href: "/picklist", roles: selling },
    { label: "Customers", href: "/customers", roles: selling },
    { label: "Orders To Upsell", href: "/docs/orders-to-upsell", roles: selling },
    { label: "Products", href: "/products", roles: selling },
    { label: "Pricelists", href: "/pricing", roles: selling },
    { label: "Sales Analysis", href: "/reports?report=sales", roles: accounting, section: "Reporting" },
    { label: "Shipping Method", href: "/setup/shipping-method", section: "Configuration" },
    { label: "Sales Area", href: "/setup/area-or-location" },
    { label: "Industry", href: "/setup/industry-type" },
  ] },
  { key: "accounting", label: "Accounting", icon: Landmark, tone: "text-van", items: [
    { label: "Journal Entries", href: "/accounting/journal", roles: accounting, section: "Books" },
    { label: "Chart of Accounts", href: "/accounting/accounts", roles: accounting },
    { label: "Picklists & Invoices", href: "/accounting/picklists", roles: accounting },
    { label: "Supplier Bills", href: "/accounting/bills", roles: ["finance", "management", "procurement"], section: "Payables" },
    { label: "Financial Statements", href: "/accounting/statements", roles: accounting, section: "Reporting" },
    { label: "Tax Reports (BIR)", href: "/accounting/tax", roles: accounting },
    { label: "Sales Book", href: "/reports?report=salesbook", roles: accounting },
    { label: "Purchase Book", href: "/reports?report=purchasebook", roles: accounting },
    { label: "Payables Aging", href: "/reports?report=apaging", roles: accounting },
    { label: "Bank Recon", href: "/docs/bank-recon", roles: accounting, section: "Documents" }, { label: "Deposit", href: "/docs/deposit", roles: accounting }, { label: "Request For Payment", href: "/docs/request-for-payment", roles: accounting }, { label: "Check Voucher", href: "/docs/check-voucher", roles: accounting },
    { label: "Journal Voucher", href: "/docs/journal-voucher", roles: accounting }, { label: "Petty Cash", href: "/docs/petty-cash", roles: accounting }, { label: "Check On Hand", href: "/docs/check-on-hand", roles: accounting }, { label: "Check Clearing", href: "/docs/check-clearing", roles: accounting },
    { label: "Company & Tax Setup", href: "/accounting/settings", roles: accounting, section: "Configuration" },
  ] },
  { key: "inventory", label: "Inventory", icon: Boxes, tone: "text-van", items: [
    { label: "Overview", href: "/stock-overview", roles: stockView, section: "Operations" },
    { label: "Run Scheduler", href: "/run-scheduler", roles: ["procurement", "management"] },
    { label: "Purchase Return", href: "/purchasing/returns", roles: buying },
    { label: "Stock Transfer Order", href: "/inventory" }, { label: "Materials Withdrawal", href: "/docs/materials-withdrawal", roles: inventoryDocs }, { label: "Delivery Receipt", href: "/deliveries", roles: moving },
    { label: "Stock Adjustment", href: "/inventory" }, { label: "Inventory Adjustments (Count)", href: "/counts", roles: inventoryDocs }, { label: "Stock Transfer Delivery Report", href: "/docs/stock-transfer-delivery-report", roles: inventoryDocs }, { label: "Stock Transfer Receiving Report", href: "/docs/stock-transfer-receiving-report", roles: inventoryDocs },
    { label: "Stock Receiving", href: "/inventory" }, { label: "Physical Onhand", href: "/counts", roles: inventoryDocs }, { label: "Request For Stock Withdrawal", href: "/docs/request-for-stock-withdrawal", roles: inventoryDocs },
    { label: "Stock Movements", href: "/movements" },
    { label: "Reordering Rules", href: "/reorder-point", roles: buying },
    { label: "Route Picking List", href: "/docs/route-picking-list", roles: inventoryDocs },
    { label: "Picking Transmittal", href: "/docs/picking-transmittal", roles: inventoryDocs },
    { label: "Print Count Tags", href: "/count-tags", roles: stockView },
    { label: "Scrap Orders", href: "/scrap", roles: inventoryDocs },
    { label: "Lot / Serial Numbers", href: "/docs/lot-serial", roles: inventoryDocs, section: "Products" },
    { label: "Inventory Report", href: "/reports?report=inventory", roles: stockView, section: "Reporting" },
    { label: "Stock Balance", href: "/reports?report=balance", roles: stockView },
    { label: "Inventory Ledger", href: "/reports?report=ledger", roles: stockView },
    { label: "Product Moves (Stock Card)", href: "/reports?report=card", roles: stockView },
    { label: "Forecasted Inventory", href: "/reports?report=forecast", roles: stockView },
    { label: "Unserved Stock", href: "/reports?report=unserved", roles: stockView },
    { label: "Stock Valuation", href: "/reports?report=stock", roles: accounting },
    { label: "Locations", href: "/locations", roles: stockView, section: "Configuration" },
    { label: "Product Categories", href: "/setup/product-categories" },
    { label: "UoM Categories", href: "/setup/uom-category" },
    { label: "Operation Types", href: "/setup/operation-type" },
    { label: "Putaway Rules", href: "/setup/putaway-rule" },
  ] },
  { key: "manufacturing", label: "Manufacturing", icon: Factory, tone: "text-warehouse", items: [
    { label: "Manufacturing Orders", href: "/docs/manufacturing-order", roles: inventoryDocs },
    { label: "Unbuild Orders", href: "/docs/unbuild-order", roles: inventoryDocs },
    { label: "Bills Of Materials", href: "/docs/bill-of-materials", roles: inventoryDocs },
    { label: "Lot / Serial Numbers", href: "/docs/lot-serial", roles: inventoryDocs },
  ] },
  { key: "logistics", label: "Logistics", icon: Truck, tone: "text-logistics", items: [
    { label: "Picklist", href: "/picklist", roles: moving },
    { label: "Deliveries", href: "/deliveries", roles: moving },
    { label: "Reconciliation", href: "/reconciliation", roles: reconciling },
  ] },
  { key: "process", label: "Process", icon: Cog, tone: "text-van", items: [{ label: "Post To GL", href: "/docs/post-to-gl", roles: ["finance"] }] },
];
