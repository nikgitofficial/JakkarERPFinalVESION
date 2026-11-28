-- Real accounting: company/tax settings, chart of accounts, double-entry journal, periods,
-- Philippine VAT and withholding tax, accounts payable.

create table company_settings (
  id                  int primary key default 1 check (id = 1),
  legal_name          text not null default 'Jakkar ERP',
  trade_name          text,
  tin                 text,
  branch_code         text not null default '000',
  rdo_code            text,
  address             text,
  phone               text,
  email               text,
  tax_type            text not null default 'VAT' check (tax_type in ('VAT','NON_VAT')),
  vat_rate            numeric(5,2) not null default 12 check (vat_rate >= 0 and vat_rate <= 30),
  percentage_tax_rate numeric(5,2) not null default 3 check (percentage_tax_rate >= 0 and percentage_tax_rate <= 30),
  income_tax_rate     numeric(5,2) not null default 25 check (income_tax_rate >= 0 and income_tax_rate <= 50),
  atp_no              text,
  atp_date            date,
  series_from         text,
  series_to           text,
  invoice_footer      text,
  updated_at          timestamptz not null default now(),
  updated_by          uuid references users(id)
);
insert into company_settings (id) values (1);
-- carry over what was typed into Setup > Default before
update company_settings set
  legal_name = coalesce((select name from setup_items where kind = 'default' and code = 'COMPANY_NAME' and is_active limit 1), legal_name),
  address    = (select name from setup_items where kind = 'default' and code = 'COMPANY_ADDRESS' and is_active limit 1),
  tin        = (select name from setup_items where kind = 'default' and code = 'COMPANY_TIN' and is_active limit 1);

create table accounts (
  id          uuid primary key default gen_random_uuid(),
  code        text not null unique check (code ~ '^[0-9A-Za-z.-]{2,12}$'),
  name        text not null,
  type        text not null check (type in ('ASSET','LIABILITY','EQUITY','INCOME','COGS','EXPENSE')),
  group_name  text,
  is_system   boolean not null default false,   -- the posting engine uses these; they can be renamed but not removed
  is_active   boolean not null default true,
  created_at  timestamptz not null default now()
);

insert into accounts (code, name, type, group_name, is_system) values
 ('1000','Cash on Hand','ASSET','Current assets',true),
 ('1010','Cash in Bank','ASSET','Current assets',true),
 ('1020','Petty Cash Fund','ASSET','Current assets',false),
 ('1100','Accounts Receivable - Trade','ASSET','Current assets',true),
 ('1110','Creditable Withholding Tax (BIR 2307)','ASSET','Current assets',true),
 ('1120','Input VAT','ASSET','Current assets',true),
 ('1200','Merchandise Inventory','ASSET','Current assets',true),
 ('1300','Prepaid Expenses','ASSET','Current assets',false),
 ('1500','Property and Equipment','ASSET','Non-current assets',false),
 ('1590','Accumulated Depreciation','ASSET','Non-current assets',false),
 ('2000','Accounts Payable - Trade','LIABILITY','Current liabilities',true),
 ('2010','Accrued Expenses','LIABILITY','Current liabilities',false),
 ('2100','Output VAT','LIABILITY','Current liabilities',true),
 ('2120','Percentage Tax Payable','LIABILITY','Current liabilities',false),
 ('2200','Expanded Withholding Tax Payable','LIABILITY','Current liabilities',true),
 ('2210','Withholding Tax on Compensation Payable','LIABILITY','Current liabilities',false),
 ('2220','SSS / PhilHealth / Pag-IBIG Payable','LIABILITY','Current liabilities',false),
 ('2300','Income Tax Payable','LIABILITY','Current liabilities',false),
 ('3000','Share Capital / Owner''s Capital','EQUITY','Equity',false),
 ('3100','Retained Earnings','EQUITY','Equity',true),
 ('3200','Opening Balance Equity','EQUITY','Equity',true),
 ('4000','Sales','INCOME','Revenue',true),
 ('4010','Sales Returns and Allowances','INCOME','Revenue',true),
 ('4020','Sales Discounts','INCOME','Revenue',false),
 ('4900','Other Income','INCOME','Other income',false),
 ('5000','Cost of Goods Sold','COGS','Cost of sales',true),
 ('5010','Purchase Price Variance','COGS','Cost of sales',true),
 ('5020','Inventory Adjustments (gain / loss)','COGS','Cost of sales',true),
 ('5030','Inventory Write-offs and Spoilage','COGS','Cost of sales',true),
 ('6000','Salaries and Wages','EXPENSE','Operating expenses',false),
 ('6010','SSS / PhilHealth / Pag-IBIG (employer)','EXPENSE','Operating expenses',false),
 ('6100','Rent','EXPENSE','Operating expenses',false),
 ('6110','Utilities','EXPENSE','Operating expenses',false),
 ('6120','Communication','EXPENSE','Operating expenses',false),
 ('6130','Transportation and Fuel','EXPENSE','Operating expenses',false),
 ('6140','Repairs and Maintenance','EXPENSE','Operating expenses',false),
 ('6150','Office Supplies','EXPENSE','Operating expenses',false),
 ('6160','Professional Fees','EXPENSE','Operating expenses',false),
 ('6170','Taxes and Licenses','EXPENSE','Operating expenses',false),
 ('6180','Depreciation','EXPENSE','Operating expenses',false),
 ('6190','Bank Charges','EXPENSE','Operating expenses',false),
 ('6200','Representation and Entertainment','EXPENSE','Operating expenses',false),
 ('6210','Insurance','EXPENSE','Operating expenses',false),
 ('6800','Interest Expense','EXPENSE','Other expenses',false),
 ('6900','Miscellaneous Expense','EXPENSE','Operating expenses',false),
 ('7000','Income Tax Expense','EXPENSE','Income tax',false);

create table accounting_periods (
  period_year  int not null,
  period_month int not null check (period_month between 1 and 12),
  status       text not null default 'CLOSED' check (status in ('OPEN','CLOSED')),
  closed_by    uuid references users(id),
  closed_at    timestamptz,
  primary key (period_year, period_month)
);

create sequence journal_number_seq;
create table journal_entries (
  id            uuid primary key default gen_random_uuid(),
  entry_no      text not null unique default ('JE-' || lpad(nextval('journal_number_seq')::text, 6, '0')),
  entry_date    date not null,
  description   text not null,
  reference     text,
  source_type   text not null default 'MANUAL',
  source_id     uuid,
  status        text not null default 'POSTED' check (status in ('POSTED','REVERSED')),
  reverses_id   uuid references journal_entries(id),
  created_by    uuid references users(id),
  created_at    timestamptz not null default now()
);
create index journal_entries_date_idx on journal_entries (entry_date, entry_no);
create index journal_entries_source_idx on journal_entries (source_type, source_id);

create table journal_lines (
  id          uuid primary key default gen_random_uuid(),
  entry_id    uuid not null references journal_entries(id),
  line_no     int not null,
  account_id  uuid not null references accounts(id),
  debit       numeric(16,2) not null default 0 check (debit >= 0),
  credit      numeric(16,2) not null default 0 check (credit >= 0),
  party_type  text check (party_type in ('CUSTOMER','SUPPLIER')),
  party_id    uuid,
  memo        text,
  check ((debit > 0) <> (credit > 0))
);
create index journal_lines_account_idx on journal_lines (account_id);
create index journal_lines_entry_idx on journal_lines (entry_id);
create index journal_lines_party_idx on journal_lines (party_type, party_id) where party_id is not null;

-- The books are append-only: a mistake is fixed by a reversing entry, never by editing or deleting.
create function journal_lines_immutable() returns trigger as $$
begin raise exception 'journal lines are never changed or deleted; post a reversing entry instead'; end; $$ language plpgsql;
create trigger journal_lines_no_change before update or delete on journal_lines for each row execute function journal_lines_immutable();

create function journal_entries_guard() returns trigger as $$
begin
  if tg_op = 'DELETE' then raise exception 'journal entries are never deleted; post a reversing entry instead'; end if;
  if new.entry_date is distinct from old.entry_date or new.description is distinct from old.description or new.entry_no is distinct from old.entry_no then
    raise exception 'a posted journal entry can''t be edited; post a reversing entry instead'; end if;
  return new;
end; $$ language plpgsql;
create trigger journal_entries_guard_t before update or delete on journal_entries for each row execute function journal_entries_guard();

-- Debits must equal credits for every entry, checked when the transaction commits.
create function journal_entry_balanced() returns trigger as $$
declare d numeric; c numeric;
begin
  select coalesce(sum(debit),0), coalesce(sum(credit),0) into d, c from journal_lines where entry_id = new.entry_id;
  if d <> c then raise exception 'journal entry is out of balance (debits % vs credits %)', d, c; end if;
  return null;
end; $$ language plpgsql;
create constraint trigger journal_lines_balanced after insert on journal_lines deferrable initially deferred
  for each row execute function journal_entry_balanced();

-- Tax details on the people we deal with
alter table customers add column tin text,
  add column vat_type text not null default 'VATABLE' check (vat_type in ('VATABLE','VAT_EXEMPT','ZERO_RATED'));
alter table suppliers add column tin text,
  add column vat_type text not null default 'VATABLE' check (vat_type in ('VATABLE','NON_VAT','VAT_EXEMPT')),
  add column default_atc text;

-- Every invoice keeps its own VAT breakdown and a snapshot of who it was billed to
alter table invoices add column vat_type text not null default 'VATABLE' check (vat_type in ('VATABLE','VAT_EXEMPT','ZERO_RATED','NON_VAT')),
  add column vatable_sales numeric(14,2) not null default 0,
  add column vat_exempt_sales numeric(14,2) not null default 0,
  add column zero_rated_sales numeric(14,2) not null default 0,
  add column vat_amount numeric(14,2) not null default 0,
  add column cogs numeric(14,2) not null default 0,
  add column bill_to_name text, add column bill_to_tin text, add column bill_to_address text;
alter table credit_notes add column vat_amount numeric(14,2) not null default 0, add column net_amount numeric(14,2) not null default 0;

-- Tax withheld by the customer when they pay us (BIR 2307 we receive)
alter table payments add column withheld_amount numeric(14,2) not null default 0 check (withheld_amount >= 0),
  add column withheld_atc text, add column cert_2307_no text,
  add constraint payments_withheld_lt_amount check (withheld_amount < amount);

-- Withholding tax rates (ATC codes). Rates are editable because the BIR revises them.
create table atc_codes (
  code        text primary key,
  description text not null,
  rate        numeric(6,3) not null check (rate >= 0 and rate <= 100),
  payee_type  text not null default 'ANY' check (payee_type in ('INDIVIDUAL','CORPORATE','ANY')),
  is_active   boolean not null default true
);
insert into atc_codes (code, description, rate, payee_type) values
 ('WC158','Income payments to suppliers of goods (top withholding agents)', 1, 'CORPORATE'),
 ('WI158','Income payments to suppliers of goods (top withholding agents)', 1, 'INDIVIDUAL'),
 ('WC160','Income payments to suppliers of services (top withholding agents)', 2, 'CORPORATE'),
 ('WI160','Income payments to suppliers of services (top withholding agents)', 2, 'INDIVIDUAL'),
 ('WC100','Rentals (real or personal property, equipment)', 5, 'CORPORATE'),
 ('WI100','Rentals (real or personal property, equipment)', 5, 'INDIVIDUAL'),
 ('WC120','Income payments to contractors', 2, 'CORPORATE'),
 ('WI120','Income payments to contractors', 2, 'INDIVIDUAL'),
 ('WI010','Professional fees, individual (gross income up to P3M, with sworn declaration)', 5, 'INDIVIDUAL'),
 ('WI011','Professional fees, individual (over P3M or no declaration)', 10, 'INDIVIDUAL'),
 ('WC010','Professional fees, juridical person (up to P720,000)', 10, 'CORPORATE'),
 ('WC011','Professional fees, juridical person (over P720,000)', 15, 'CORPORATE');

-- One row per withholding: tax we withheld from a supplier (EWT payable) or a customer withheld from us (CWT).
create table withholding_entries (
  id            uuid primary key default gen_random_uuid(),
  direction     text not null check (direction in ('WITHHELD_BY_US','WITHHELD_FROM_US')),
  party_type    text not null check (party_type in ('CUSTOMER','SUPPLIER')),
  party_id      uuid not null,
  atc           text,
  income_payment numeric(14,2) not null default 0,
  rate          numeric(6,3),
  amount        numeric(14,2) not null check (amount > 0),
  entry_date    date not null,
  source_type   text not null,
  source_id     uuid not null,
  cert_no       text,
  is_void       boolean not null default false,
  created_at    timestamptz not null default now()
);
create index withholding_date_idx on withholding_entries (direction, entry_date) where not is_void;

-- Accounts payable: supplier bills and the payments made against them
create sequence ap_bill_seq;
create sequence ap_payment_seq;
create table ap_bills (
  id           uuid primary key default gen_random_uuid(),
  bill_no      text not null unique default ('BILL-' || lpad(nextval('ap_bill_seq')::text, 5, '0')),
  supplier_id  uuid not null references suppliers(id),
  supplier_ref text,
  bill_date    date not null,
  due_date     date,
  description  text,
  source_type  text not null default 'MANUAL' check (source_type in ('RECEIPT','MANUAL')),
  source_id    uuid,
  vat_type     text not null default 'VATABLE' check (vat_type in ('VATABLE','NON_VAT','VAT_EXEMPT')),
  gross        numeric(14,2) not null check (gross > 0),
  vat_amount   numeric(14,2) not null default 0,
  net_amount   numeric(14,2) not null,
  paid         numeric(14,2) not null default 0,
  atc          text,
  status       text not null default 'OPEN' check (status in ('OPEN','PARTIAL','PAID','VOID')),
  void_reason  text,
  created_by   uuid references users(id),
  created_at   timestamptz not null default now(),
  check (paid >= 0 and paid <= gross)
);
create index ap_bills_supplier_idx on ap_bills (supplier_id, bill_date desc);
create index ap_bills_status_idx on ap_bills (status, due_date);
create table ap_bill_lines (
  id          uuid primary key default gen_random_uuid(),
  bill_id     uuid not null references ap_bills(id),
  account_id  uuid not null references accounts(id),
  description text,
  amount      numeric(14,2) not null check (amount > 0)   -- gross, VAT included
);
create table ap_payments (
  id            uuid primary key default gen_random_uuid(),
  payment_no    text not null unique default ('APP-' || lpad(nextval('ap_payment_seq')::text, 5, '0')),
  supplier_id   uuid not null references suppliers(id),
  method        text not null check (method in ('CASH','CHEQUE','BANK_TRANSFER')),
  amount        numeric(14,2) not null check (amount > 0),         -- settled against bills (gross)
  withheld_amount numeric(14,2) not null default 0 check (withheld_amount >= 0),
  atc           text,
  reference_no  text,
  paid_date     date not null default current_date,
  notes         text,
  status        text not null default 'POSTED' check (status in ('POSTED','VOID')),
  void_reason   text,
  created_by    uuid references users(id),
  created_at    timestamptz not null default now(),
  check (withheld_amount < amount)
);
create table ap_payment_allocations (
  payment_id uuid not null references ap_payments(id),
  bill_id    uuid not null references ap_bills(id),
  amount     numeric(14,2) not null check (amount > 0),
  primary key (payment_id, bill_id)
);
