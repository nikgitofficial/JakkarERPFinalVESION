-- Employee self-service app: staff sign in with their work email and their time clock PIN, view their pay and attendance,
-- file leave and send absence notices. Leave they file has no ERP user behind it, so created_by becomes optional.
alter table leave_requests alter column created_by drop not null;
alter table leave_requests add column filed_by_employee boolean not null default false;

create sequence notice_seq start 1;
create table absence_notices (
  id uuid primary key default gen_random_uuid(),
  notice_no text not null unique default ('AN-' || lpad(nextval('notice_seq')::text, 4, '0')),
  employee_id uuid not null references employees(id),
  notice_date date not null,
  kind text not null default 'ABSENT' check (kind in ('ABSENT','LATE','HALF_DAY')),
  reason text not null,
  status text not null default 'PENDING' check (status in ('PENDING','ACKNOWLEDGED')),
  hr_note text,
  acknowledged_by uuid references users(id),
  acknowledged_at timestamptz,
  created_at timestamptz not null default now()
);
create index absence_notices_emp_idx on absence_notices (employee_id, notice_date desc);
create index absence_notices_status_idx on absence_notices (status, created_at desc);
create index employees_email_idx on employees (lower(email)) where email is not null;
