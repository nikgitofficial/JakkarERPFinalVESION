-- HR: employee 201 file, family, education, work history, documents, pay rate history. Departments, positions and branches are setup lists.
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check
  check (role in ('admin','procurement','warehouse','sales','logistics','finance','management','hr'));

create sequence employee_seq start 1;
create table employees (
  id               uuid primary key default gen_random_uuid(),
  employee_no      text not null unique default ('EMP-' || lpad(nextval('employee_seq')::text, 4, '0')),
  last_name        text not null,
  first_name       text not null,
  middle_name      text,
  suffix           text,
  birthdate        date not null,
  birthplace       text,
  sex              text not null check (sex in ('MALE','FEMALE')),
  civil_status     text not null default 'SINGLE' check (civil_status in ('SINGLE','MARRIED','WIDOWED','SEPARATED','ANNULLED')),
  citizenship      text not null default 'Filipino',
  religion         text,
  blood_type       text,
  mobile_no        text,
  email            text,
  address          text,                 -- present address: house no., street, barangay
  city             text,
  province         text,
  zip              text,
  permanent_address text,
  father_name      text,
  mother_maiden_name text,
  spouse_name      text,
  spouse_occupation text,
  emergency_name   text,
  emergency_relation text,
  emergency_phone  text,
  emergency_address text,
  tin              text,                 -- government numbers are kept as digits only
  sss_no           text,
  philhealth_no    text,
  pagibig_no       text,
  umid_no          text,
  department_id    uuid references setup_items(id),
  position_id      uuid references setup_items(id),
  branch_id        uuid references setup_items(id),
  supervisor_id    uuid references employees(id),
  employment_status text not null default 'PROBATIONARY'
                   check (employment_status in ('PROBATIONARY','REGULAR','CONTRACTUAL','PROJECT','SEASONAL','CASUAL','PART_TIME')),
  status           text not null default 'ACTIVE' check (status in ('ACTIVE','RESIGNED','TERMINATED','RETIRED','END_OF_CONTRACT')),
  date_hired       date not null,
  regularization_date date,
  separation_date  date,
  separation_reason text,
  pay_type         text not null default 'MONTHLY' check (pay_type in ('MONTHLY','DAILY','HOURLY')),
  basic_rate       numeric(12,2) not null default 0 check (basic_rate >= 0),   -- per month, per day or per hour, as pay_type says
  hours_per_day    numeric(4,2) not null default 8 check (hours_per_day > 0 and hours_per_day <= 24),
  days_per_year    int not null default 313 check (days_per_year in (261, 313, 365)),
  allowance_monthly numeric(12,2) not null default 0 check (allowance_monthly >= 0),
  pay_frequency    text not null default 'SEMI_MONTHLY' check (pay_frequency in ('SEMI_MONTHLY','MONTHLY','WEEKLY')),
  pay_method       text not null default 'CASH' check (pay_method in ('CASH','BANK','CHEQUE')),
  bank_name        text,
  bank_account_no  text,
  deduct_sss       boolean not null default true,
  deduct_philhealth boolean not null default true,
  deduct_pagibig   boolean not null default true,
  minimum_wage_earner boolean not null default false,
  notes            text,
  created_by       uuid references users(id),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (separation_date is null or separation_date >= date_hired)
);
create unique index employees_tin_idx on employees (tin) where tin is not null;
create unique index employees_sss_idx on employees (sss_no) where sss_no is not null;
create unique index employees_philhealth_idx on employees (philhealth_no) where philhealth_no is not null;
create unique index employees_pagibig_idx on employees (pagibig_no) where pagibig_no is not null;
create index employees_status_idx on employees (status, last_name, first_name);
create index employees_dept_idx on employees (department_id);

create table employee_family (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  relation    text not null check (relation in ('SIBLING','CHILD','SPOUSE','PARENT','OTHER')),
  name        text not null,
  birthdate   date,
  occupation  text,
  contact_no  text,
  is_dependent boolean not null default false
);
create index employee_family_emp_idx on employee_family (employee_id);

create table employee_education (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  level       text not null check (level in ('ELEMENTARY','HIGH_SCHOOL','SENIOR_HIGH','VOCATIONAL','COLLEGE','MASTERS','DOCTORATE')),
  school      text not null,
  course      text,
  year_graduated int check (year_graduated between 1940 and 2100),
  honors      text
);
create index employee_education_emp_idx on employee_education (employee_id);

create table employee_work_history (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  company     text not null,
  position    text,
  date_from   date,
  date_to     date,
  reason_leaving text
);
create index employee_work_emp_idx on employee_work_history (employee_id);

create table employee_documents (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  doc_type    text not null,
  status      text not null default 'PENDING' check (status in ('PENDING','SUBMITTED')),
  date_submitted date,
  expiry_date date,
  remarks     text
);
create index employee_documents_emp_idx on employee_documents (employee_id);

create table employee_rate_history (
  id          uuid primary key default gen_random_uuid(),
  employee_id uuid not null references employees(id) on delete cascade,
  effective_date date not null,
  pay_type    text not null,
  basic_rate  numeric(12,2) not null,
  monthly     numeric(12,2) not null,
  reason      text,
  changed_by  uuid references users(id),
  created_at  timestamptz not null default now()
);
create index employee_rate_history_emp_idx on employee_rate_history (employee_id, effective_date desc);
