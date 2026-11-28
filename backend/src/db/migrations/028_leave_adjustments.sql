-- HR can add or remove leave days for one employee in one year (carry-over, longer entitlement, corrections).
create table leave_adjustments (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  leave_type_id uuid not null references leave_types(id),
  year int not null check (year between 2000 and 2100),
  days numeric(6,2) not null check (days <> 0),
  note text not null,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);
create index leave_adjustments_emp_idx on leave_adjustments (employee_id, year);
