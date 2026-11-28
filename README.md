# Jakkar ERP

Two apps in one folder: `backend` (Express + PostgreSQL, port 4000) and `frontend` (Next.js, port 3000).

## First-time setup
1. Install Node.js 20+. The database is PostgreSQL; the recommended host is Neon (neon.tech). Copy its connection string.
2. Copy `backend\.env.example` to `backend\.env` and set `DATABASE_URL` (the Neon string, keep `?sslmode=require`) and two different secrets of 32+ characters.

## Run (two separate Command Prompt windows)
Window 1 - backend:
    cd backend
    npm install
    npm run db:migrate
    npm run db:seed
    npm run dev

Window 2 - frontend:
    cd frontend
    npm install
    npm run dev

Or just double-click `start-backend.bat` and `start-frontend.bat` (they do the same steps).

Open http://localhost:3000 and sign in with the admin from `backend\.env`
(default `admin@jakkar.local` / `ChangeMe123!`). Change that password for real use.

## Users
Sign in as admin, open **Users** in the sidebar, and click **New user**.

## Menu, Setup and documents
The sidebar follows the Jakkar menu: Admin, Setup, Purchasing, Sales, Accounting, Inventory, Process (plus Logistics for trips and deliveries).
- Existing screens are linked into the matching group (Purchase Order opens Purchasing, Sales Invoicing opens Invoices, Stock Adjustment/Transfer/Receiving open Physical Onhand, and so on).
- **Setup lists** (Banks, Department, Profit Center, Subsidiary, Units, Account Group, Expense Profile, Major Description, Tax Profile, Delivered To, Area Or Location, Industry Type, Chart Of Account, Sub Account Claim, Default, Create Navigation): management and admin maintain them, everyone can read.
- **Warehouse** and **Truck Profile** manage the stock locations (Warehouse and Logistics can edit; a location holding stock can't be deactivated).
- **Documents** (Purchase Request, Non Trade/Trade Purchases, Vendor Item Return, Debit/Credit Memo, Customer Order, Create SO From BSO, Quotation, Pick List, Bank Recon, Deposit, Request For Payment, Check Voucher, Journal Voucher, Petty Cash, Check On Hand, Check Clearing, Materials Withdrawal, Stock Transfer Delivery/Receiving Report, Request For Stock Withdrawal, Daily Attendance Report) share one flow: Draft -> Approved by management -> (accounting documents) Posted from **Post To GL**, or Cancelled with a reason. Numbers run PR-0001, PR-0002, ...
- These documents are **records only**: approving or posting them does not move stock or write ledger entries yet. Real stock changes are made on Stock on hand.
- **Reorder Point** lists products at or below their reorder level. **Roles** (Admin) shows what each role can do.
- **Dashboard** sales charts (year, month, day, salesman) and the Top Customer, Vendor Dues and Check Deposited tabs read real data: invoices, approved supplier invoices and deposit/check documents.
- **Reports** (top bar): Sales by customer, Stock valuation and a Document register, each with date filters, **Export CSV** (opens in Excel) and **Print**.
- Approved documents have **Make ...** buttons that carry the party, lines and amount into the next document (Quotation -> Customer Order -> SO / Pick List, Purchase Request -> Trade / Non Trade Purchases, Request For Payment -> Check Voucher, Check On Hand -> Deposit, Transfer Delivery -> Receiving Report). Every document has **Print**.
- Printouts use the company details in **Setup -> Default**: add the settings `COMPANY_NAME`, `COMPANY_ADDRESS` and `COMPANY_TIN`.
- Bank, department, warehouse, supplier and customer fields suggest names from the Setup lists; people can still type something else.

After updating, run `npm run db:migrate` in `backend` (start-backend.bat does it) to create the new tables.

## Odoo-style apps (added)

The sidebar now has the apps from the Jakkar Odoo screens: **Calendar, Contacts, CRM, Sales, Purchasing, Inventory, Manufacturing** (plus the existing groups). The **branch picker** (top bar, from Setup > Branches; "Davao Branch" is created by migration 015) labels the session only; data is not split by branch yet.

Working screens (real data):
- **Calendar** - day/week/month, invite people, "Me" or (Management/Admin) "Everybody" with a people checklist.
- **Contacts** - customers and suppliers in one searchable address book.
- **CRM** - drag-and-drop pipeline (New, Qualified, Proposition, Won, add your own columns), My Pipeline, mark lost, Pipeline Analysis report.
- **Inventory** - Overview cards per warehouse/truck, **Run Scheduler** (drafts a Purchase Request for items at or below reorder level), Print Count Tags, Locations.
- **Reports** - Inventory report, Stock balance, Inventory ledger, Product moves (stock card, running balance), Forecasted inventory (on hand + open POs - unserved orders), Unserved stock, Purchase analysis, Pipeline analysis. Each report is limited to the roles that may see it.

Records only (document flow: draft > approved > posted; they do not move stock or post to the books): Request For Quotation, Orders To Upsell, Route Picking List, Picking Transmittal, Inventory Count Tags, Scrap, Lot / Serial Numbers, Bill Of Materials, Manufacturing Order, Unbuild Order. New Setup lists: Branches, Sales Teams, Tags, Shipping Method, UoM Categories, Product Categories, Operation Types, Putaway Rules, Vendor Pricelists.

Existing screens are linked into the new groups (Quotations, Pricelists, Reordering Rules, Sales/Purchase Return, Adjustments, Transfers, Product Moves ...).


## Philippine tax and accounting (BIR)

The system keeps a double-entry general ledger. Sales, collections, credit notes, returns, stock receipts and adjustments, supplier bills and supplier payments post to it automatically.

- **VAT.** Prices are VAT-inclusive; the 12% VAT is carved out of the invoice total (`gross × 12 / 112`). Customers can be VATable, VAT-exempt or zero-rated; the invoice shows VATable, exempt and zero-rated sales and the VAT. A non-VAT company charges no VAT and gets a percentage tax (3%) report instead. Rates live in Accounting → Company & Tax Setup.
- **Invoices.** BIR-style sales invoice with seller/buyer TIN, branch code, ATP number and series. Collection receipts are internal records (under EOPT the invoice is the principal document).
- **Withholding tax.** Collections can record tax a customer withheld (creditable, BIR 2307 received; SAWT report). Supplier payments can withhold expanded tax by ATC (QAP report; printable Form 2307 per supplier per quarter).
- **Books and reports.** Journal, chart of accounts, general ledger, trial balance, income statement (with an estimated income tax), balance sheet, sales book, purchase book, VAT summary for 2550M/2550Q, payables aging.
- **Controls.** Append-only journal (corrections are reversals), debits must equal credits (enforced by the database), month-end close with admin-only reopen.
- **Costing.** Standard cost per product; purchase price variance goes to its own account.

Not included: senior/PWD discounts, VAT-exclusive pricing, income-tax return computation, BIR e-filing/EIS integration, fixed assets and depreciation, payroll. Tax rates and ATC codes are editable defaults, not tax advice; confirm them with your accountant.

See `DEPLOY.md` for Neon setup, production start and the go-live checklist.

## Delivery flow (salesman, picklist, DR)

1. **Setup → Truck Profile**: add trucks with model and plate number. **Setup → Drivers / Helpers**: add the people. **Setup → Routes**: routes as before.
2. **Setup → Salesmen**: each salesman gets a standing route, truck, driver and helper.
3. **Sales → Booking Sales Order**: choose the salesman, customer, delivery date and items. The route, truck (model, plate), driver and helper fill in automatically. Save as draft.
4. A manager approves it. It lands on **Logistics → Picklist** for that salesman and date. No invoice yet.
5. Print the picklist for the warehouse. When the goods are handed over, press **DR** on the booking: stock moves warehouse → truck → customer, the delivery and invoice are created and the journal entry is posted in one step.
6. **Logistics → Deliveries** lists DRs and invoices. **Reconciliation** closes the day's run as before.

The old Trips and Loading screens were removed; their API endpoints remain for existing data.

## Purchase flow (RFQ to bill)

1. **Purchasing → Request For Quotation → New RFQ**: choose the vendor, products, vendor reference, order deadline and receipt date. Save.
2. **Send by email** or **Print RFQ**: the status becomes *RFQ sent*. The dashboard counts RFQs to send, waiting and late.
3. **Confirm order**: the RFQ becomes a purchase order (**Purchase Order** tab).
4. **Receive goods** (warehouse): stock goes in. The books record inventory against *Goods Received Not Billed* (2150). No payable yet.
5. **Create bill** (finance or procurement): bills what was received and not yet billed. This moves the amount to Accounts Payable and claims input VAT. The order shows *Waiting bill* until then, and *Fully billed* after.
6. Pay it in **Accounting → Bills**. Run `npm run db:migrate` in backend to add migration 018.

## Inventory additions

- **Purchase Return** (Purchasing → Vendor Item Return, or Inventory → Purchase Return): on a received purchase order press **Return goods**. Stock leaves the receiving warehouse and the return refers to the PO number. Goods not billed yet are removed from *Goods Received Not Billed* and will not be billed. Goods already billed get a vendor credit that reduces the open bill (if the bill is already paid, get a refund from the vendor first).
- **Run Scheduler** now drafts one **RFQ per vendor** for low-stock items, using the vendor and price of each item's last order. Items never ordered before go on one draft Purchase Request. Items already on an open RFQ are skipped.
- **Scrap Orders** (Inventory → Scrap Orders): draft, then **Validate** to take the stock out and post the loss to the journal.
- Run `npm run db:migrate` in backend to add migration 019.

## Inventory overview cards and count sessions

- **Inventory > Overview** now shows, per warehouse, a Receipts card and a Deliveries card with four numbers each: To process, Waiting, Late, Back orders (receipts = purchase orders to receive / still draft or sent / past their expected date / partly received; deliveries = picklist orders due / scheduled later / overdue / partly delivered in the last 30 days). Each card opens the matching list. Items, PCS, value and low-stock cards stay below.
- **Inventory > Inventory Adjustments (Count)** (`/counts`): pick a warehouse or truck, a scope (all products, one category or one product) and a count date. The system snapshots the theoretical quantity, you print the count sheet, type the counted PCS, and see Counted vs Theoretical vs Difference. **Validate** posts only the differences as stock adjustments (gains Dr Inventory / Cr Inventory Adjustment, losses the reverse). Uncounted products are left alone. Warehouse staff create and count; warehouse or management validate; finance and logistics can view.
- Migration `020_inventory_counts.sql` adds the two tables. Run `npm run db:migrate` in `backend`.

## HR (employee 201 file)

New **HR** menu with the new **HR** role (Users page: "Human Resources"). HR can add and edit; Management can view; everyone else is refused, because pay and government numbers are sensitive.

- **Employees** (`/hr/employees`): search by name, employee no. or TIN; filter by status, department and employment type; monthly and half-month pay on the list.
- **Employee record** (tabs): Personal (name, birthdate with automatic age, birthplace, sex, civil status, address, emergency contact, father, mother's maiden name, spouse) · Family (siblings, children, dependents) · Government IDs (TIN, SSS, PhilHealth, Pag-IBIG, UMID; dashes optional, stored as digits, duplicates refused) · Employment (department, position, branch, supervisor, employment type, date hired, regularization, length of service; Separate / Reinstate) · Compensation · Education and previous employment · 201 documents checklist (submitted / pending / expiry). Print 201 gives a one-page file.
- **Employee number** is assigned automatically (EMP-0001, EMP-0002 ...).
- **Compensation**: enter the rate as monthly, daily or hourly, with hours per day and 261 / 313 / 365 working days a year. The system works out monthly, half-month (per cut-off), daily, hourly and annual pay (DOLE method), keeps a pay-rate history whenever the rate changes, and shows an estimate of employee SSS, PhilHealth, Pag-IBIG and withholding tax with take-home per month and per cut-off. The statutory tables are in one file, `backend/src/services/compensation.ts`; check them against the agencies' current circulars.
- **HR dashboard**: headcount, payroll, birthdays in 30 days, probationary staff due for regularization, new hires, missing government numbers.
- Departments, positions and branches are maintained under HR → Configuration (HR and Management can edit them).
- Migration `021_hr.sql`. Run `npm run db:migrate` in `backend`.

### Attendance, leave, holidays and payroll (migration 022)

- **Attendance** (`/hr/attendance`): a daily sheet for all employees (status, time in/out, approved overtime hours). Late and undertime are worked out from each employee's shift (set on the Employment tab). The **Employee DTR** tab shows a month and prints.
- **Holidays**: enter each year's regular holidays and special non-working days.
- **Leave**: requests, approve / reject / cancel, yearly balances and leave types (Service incentive leave 5 days, maternity, paternity, solo parent, leave without pay are pre-loaded; vacation and sick are 0 = no limit until you set days). Approving checks the balance and writes the days into attendance; rest days and holidays are not counted.
- **Payroll**: create a run for a period and pay schedule (twice a month, monthly, weekly). Payslips are computed from rate, attendance, leave and holidays: absences, late/undertime, overtime (125% ordinary day, higher on rest days and holidays), rest-day and holiday premiums (regular holiday 200%, special 130%, rest day 130%), allowance, SSS / PhilHealth / Pag-IBIG (a month's amount split across the cut-offs) and withholding tax on each cut-off's taxable pay. Adjust a payslip with manual lines (loans, bonuses), recompute, print payslips and the register, then **Finalize** to lock the run and its attendance.
- Rules to know: monthly-paid staff count as present on working days unless marked absent; daily and hourly staff are paid only for days marked present, paid leave and regular holidays. Weekly rest day is Sunday (313-day factor), Saturday and Sunday (261), or none (365). Not included yet: 13th month pay, final pay, loan schedules, posting payroll to the accounting journal.


## Time clock (PIN + photo, Expo app)
- Run `npm run db:migrate` in `backend/` (migration 023).
- Backend `.env`: `BLOB_READ_WRITE_TOKEN` (create a **private** Vercel Blob store), `BLOB_ACCESS=private`, `TIMECLOCK_SECRET` (set once; changing it invalidates all PINs).
- HR creates PINs (Employee → Employment → Time clock) and registers phones (HR → Time Clock Phones).
- The phone app lives in `timeclock/` (see its README). HR reviews punches with photos at HR → Time Logs (Photos).

See `DEPLOY.md` for the go-live checklist.

## Employee app (Expo, `employee/`)
- Staff sign in with their **work email** (username) and **6-digit PIN** (password, same as the time clock). Needs migration 027 (`npm run db:migrate`).
- They see finalized payslips, attendance (present / late / absent by month), leave credits, apply for leave (HR approves under HR → Leave) and send notices of absence (HR → Leave → Notices of absence).
- API lives under `/api/ess`; tokens are separate from ERP user tokens and stop working when HR resets the PIN. See `employee/README.md`.
- PINs are 6 digits, unique, stored hashed; 5 wrong tries lock a phone for 10 minutes; punches within 60s of the last one are refused.

## Security and performance notes
- Web app runs on Next 15 / React 19 (Next 14 has unpatched advisories). Use Node 20+.
- Production sends a Content-Security-Policy, HSTS and the usual hardening headers; API responses are `Cache-Control: no-store` and gzip-compressed.
- The API retries a plain read once if the database connection drops or Neon is waking up; pool timeout is 20 s with TCP keep-alive.
- Known, accepted: `npm audit` reports a zod DoS advisory (fix needs zod 4, a breaking change). Request bodies are capped at 100 KB (400 KB for time clock photos), which limits exposure.
- Before going live: strong unique JWT secrets, a real `TIMECLOCK_SECRET`, HTTPS in front of the API (phones should use https, then `usesCleartextTraffic` can be removed), and a private Vercel Blob store.

## Manual absence / late deductions
- Migration 024. On a draft payroll run, **Absences & lates** opens a grid where HR types the absence and late/undertime amounts per employee.
- Tick "I will enter these by hand" and attendance no longer decides these two deductions (blank = 0). Leave it unticked and a typed amount still replaces the automatic figure for that employee; blank = automatic. A single payslip can also be set from its own window ("Use automatic" resets it).
- Typed amounts survive Recompute and are locked when the run is finalized. Attendance is still recorded and shown for reference.
- Monthly-paid staff: the amount is subtracted from full basic pay. Daily/hourly staff are still paid only for days present, so a typed absence is an extra deduction.

## Typed SSS / PhilHealth / Pag-IBIG / tax amounts
- Migration 025. On an employee (Compensation tab, "Type the amounts yourself") HR can enter monthly SSS, PhilHealth, Pag-IBIG and withholding-tax amounts.
- A typed amount (0 allowed) replaces the agency table for that item and ignores its tick box; blank = computed from the tables. Payslips split a monthly amount across the cut-offs (half on a twice-a-month schedule). The monthly estimate on the employee screen follows the typed amounts.
- TIN and the SSS / PhilHealth / Pag-IBIG numbers are still kept under Government IDs.

## Stock card ordering (migration 026)
Stock movements now carry a posting sequence (`seq`). The stock card, movements list and ledger report order by it, so the running balance always follows the order things were posted (a transfer shows OUT then IN). Run `npm run db:migrate`; existing rows are numbered in the order they were written.
