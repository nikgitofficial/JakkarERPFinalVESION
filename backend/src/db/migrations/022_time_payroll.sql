-- Attendance, leave, holidays and payroll for the HR module.
alter table employees add column shift_start time not null default '08:00';
alter table employees add column shift_end time not null default '17:00';
alter table employees add column break_minutes int not null default 60 check (break_minutes between 0 and 240);

create table holidays (
  id uuid primary key default gen_random_uuid(),
  holiday_date date not null unique,
  name text not null,
  kind text not null check (kind in ('REGULAR','SPECIAL'))
);

create table leave_types (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  days_per_year numeric(5,1) not null default 0 check (days_per_year >= 0),
  is_paid boolean not null default true,
  is_active boolean not null default true
);
insert into leave_types (code, name, days_per_year, is_paid) values
  ('SIL','Service incentive leave',5,true), ('VL','Vacation leave',0,true), ('SL','Sick leave',0,true),
  ('ML','Maternity leave',105,true), ('PL','Paternity leave',7,true), ('SPL','Solo parent leave',7,true), ('LWOP','Leave without pay',0,false);

create sequence leave_seq start 1;
create table leave_requests (
  id uuid primary key default gen_random_uuid(),
  request_no text not null unique default ('LV-' || lpad(nextval('leave_seq')::text, 4, '0')),
  employee_id uuid not null references employees(id),
  leave_type_id uuid not null references leave_types(id),
  date_from date not null,
  date_to date not null,
  days numeric(5,1) not null check (days > 0),
  reason text,
  status text not null default 'PENDING' check (status in ('PENDING','APPROVED','REJECTED','CANCELLED')),
  decided_by uuid references users(id),
  decided_at timestamptz,
  created_by uuid not null references users(id),
  created_at timestamptz not null default now(),
  check (date_to >= date_from)
);
create index leave_requests_emp_idx on leave_requests (employee_id, date_from);

create table attendance (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  work_date date not null,
  status text not null check (status in ('PRESENT','ABSENT','LEAVE_PAID','LEAVE_UNPAID')),
  time_in time,
  time_out time,
  late_minutes int not null default 0,
  undertime_minutes int not null default 0,
  worked_hours numeric(5,2),
  ot_hours numeric(5,2) not null default 0 check (ot_hours >= 0 and ot_hours <= 24),
  remarks text,
  leave_request_id uuid references leave_requests(id),
  updated_by uuid references users(id),
  updated_at timestamptz not null default now(),
  unique (employee_id, work_date)
);
create index attendance_date_idx on attendance (work_date);

create sequence payroll_seq start 1;
create table payroll_periods (
  id uuid primary key default gen_random_uuid(),
  period_no text not null unique default ('PR-' || lpad(nextval('payroll_seq')::text, 4, '0')),
  date_from date not null,
  date_to date not null,
  pay_date date not null,
  frequency text not null check (frequency in ('SEMI_MONTHLY','MONTHLY','WEEKLY')),
  status text not null default 'DRAFT' check (status in ('DRAFT','FINALIZED')),
  created_by uuid not null references users(id),
  finalized_by uuid references users(id),
  finalized_at timestamptz,
  created_at timestamptz not null default now(),
  check (date_to >= date_from)
);

create table payslips (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references payroll_periods(id) on delete cascade,
  employee_id uuid not null references employees(id),
  pay_type text not null,
  rate numeric(12,2) not null,
  monthly numeric(12,2) not null,
  daily numeric(12,2) not null,
  hourly numeric(12,2) not null,
  basic_pay numeric(12,2) not null default 0,
  overtime_pay numeric(12,2) not null default 0,
  premium_pay numeric(12,2) not null default 0,       -- holiday and rest-day premiums
  allowance numeric(12,2) not null default 0,
  other_earnings numeric(12,2) not null default 0,
  gross numeric(12,2) not null default 0,
  absence_deduction numeric(12,2) not null default 0,
  late_deduction numeric(12,2) not null default 0,
  sss numeric(12,2) not null default 0,
  philhealth numeric(12,2) not null default 0,
  pagibig numeric(12,2) not null default 0,
  tax numeric(12,2) not null default 0,
  other_deductions numeric(12,2) not null default 0,
  total_deductions numeric(12,2) not null default 0,
  net numeric(12,2) not null default 0,
  days_worked numeric(6,2) not null default 0,
  absent_days numeric(6,2) not null default 0,
  leave_days numeric(6,2) not null default 0,
  late_minutes int not null default 0,
  ot_hours numeric(7,2) not null default 0,
  unique (period_id, employee_id)
);
create index payslips_emp_idx on payslips (employee_id);

create table payslip_lines (
  id uuid primary key default gen_random_uuid(),
  payslip_id uuid not null references payslips(id) on delete cascade,
  kind text not null check (kind in ('EARNING','DEDUCTION')),
  label text not null,
  amount numeric(12,2) not null check (amount >= 0),
  taxable boolean not null default true
);
create index payslip_lines_idx on payslip_lines (payslip_id);
