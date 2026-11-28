-- An employee HR took out of one payroll run (held pay, paid separately). Recompute keeps them out until HR adds them back.
create table payroll_holds (
  period_id uuid not null references payroll_periods(id) on delete cascade,
  employee_id uuid not null references employees(id),
  reason text,
  created_by uuid references users(id),
  created_at timestamptz not null default now(),
  primary key (period_id, employee_id)
);
