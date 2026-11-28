-- Payroll in the books, plus 13th-month and final pay runs.
insert into accounts (code, name, type, group_name, is_system) values
  ('2230', 'Employee Loans and Other Deductions Payable', 'LIABILITY', 'Current liabilities', false),
  ('6020', '13th Month and Final Pay', 'EXPENSE', 'Operating expenses', false)
on conflict (code) do nothing;

alter table payroll_periods add column journal_entry_id uuid references journal_entries(id);
alter table payroll_periods add column posted_at timestamptz;

create sequence special_pay_seq;
create table special_pay_runs (
  id uuid primary key default gen_random_uuid(),
  run_no text not null unique default ('SP-' || lpad(nextval('special_pay_seq')::text, 4, '0')),
  kind text not null check (kind in ('THIRTEENTH','FINAL')),
  year int not null check (year between 2000 and 2100),
  pay_date date not null,
  status text not null default 'DRAFT' check (status in ('DRAFT','FINALIZED')),
  note text,
  journal_entry_id uuid references journal_entries(id),
  posted_at timestamptz,
  created_by uuid references users(id),
  finalized_by uuid references users(id),
  finalized_at timestamptz,
  created_at timestamptz not null default now()
);
create table special_pay_items (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references special_pay_runs(id) on delete cascade,
  employee_id uuid not null references employees(id),
  gross numeric(12,2) not null default 0,
  deductions numeric(12,2) not null default 0,
  net numeric(12,2) not null default 0,
  unique (run_id, employee_id)
);
create index special_pay_items_emp_idx on special_pay_items (employee_id);
create table special_pay_lines (
  id uuid primary key default gen_random_uuid(),
  item_id uuid not null references special_pay_items(id) on delete cascade,
  kind text not null check (kind in ('EARNING','DEDUCTION')),
  category text not null default 'PAY' check (category in ('PAY','TAX','CONTRIBUTION','OTHER')),
  label text not null,
  amount numeric(12,2) not null check (amount >= 0),
  auto boolean not null default false
);
create index special_pay_lines_idx on special_pay_lines (item_id);
