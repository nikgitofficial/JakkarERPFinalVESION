-- Time clock: employees punch in and out on a phone with a PIN and a photo.
alter table employees add column pin_hash text;
alter table employees add column pin_set_at timestamptz;
create unique index employees_pin_idx on employees (pin_hash) where pin_hash is not null;

create table timeclock_devices (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_hash text not null unique,        -- the device key itself is shown once and never stored
  is_active boolean not null default true,
  last_seen_at timestamptz,
  created_by uuid references users(id),
  created_at timestamptz not null default now()
);

create table time_logs (
  id uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id),
  kind text not null check (kind in ('IN','OUT')),
  logged_at timestamptz not null default now(),   -- always the server's clock
  work_date date not null,                        -- Philippine date of the shift it belongs to
  device_id uuid references timeclock_devices(id),
  photo_key text,                                 -- blob pathname (or file name on disk)
  photo_url text,
  applied boolean not null default true,          -- false when attendance could not be updated (on leave, or already paid)
  note text
);
create index time_logs_emp_idx on time_logs (employee_id, logged_at desc);
create index time_logs_date_idx on time_logs (work_date, logged_at);
