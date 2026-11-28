-- Route van salesmen, and a company minimum daily wage.
--
-- A BOOKING salesman takes orders that are approved, picked and delivered by a truck (existing flow).
-- A ROUTE_VAN salesman drives a loaded van and sells on the spot. A manual picklist (the van load) moves stock from
-- the warehouse into the van. At remittance the day's sales are entered: each one becomes an invoice, cash is recorded
-- as a collection, and whatever was not sold returns to the warehouse.

alter table company_settings add column if not exists minimum_daily_wage numeric(12,2) check (minimum_daily_wage is null or minimum_daily_wage >= 0);

alter table salesmen add column if not exists kind text not null default 'BOOKING' check (kind in ('BOOKING','ROUTE_VAN'));

create sequence if not exists van_load_seq start 1;
create sequence if not exists van_remit_seq start 1;

create table van_loads (
  id           uuid primary key default gen_random_uuid(),
  load_no      text not null unique default ('VL-' || lpad(nextval('van_load_seq')::text, 4, '0')),
  salesman_id  uuid not null references salesmen(id),
  warehouse_id uuid not null references locations(id),
  vehicle_id   uuid not null references locations(id),
  load_date    date not null,
  status       text not null default 'LOADED' check (status in ('LOADED','REMITTED','CANCELLED')),
  notes        text,
  created_by   uuid not null references users(id),
  created_at   timestamptz not null default now()
);
create index van_loads_salesman_idx on van_loads (salesman_id, load_date desc);
create index van_loads_status_idx on van_loads (status, load_date desc);

create table van_load_lines (
  id         uuid primary key default gen_random_uuid(),
  load_id    uuid not null references van_loads(id) on delete cascade,
  product_id uuid not null references products(id),
  unit       text not null check (unit in ('BOX','PACK','PCS')),
  qty        integer not null check (qty > 0),
  qty_pcs    integer not null check (qty_pcs > 0),
  unique (load_id, product_id)
);

create table van_remittances (
  id             uuid primary key default gen_random_uuid(),
  remit_no       text not null unique default ('RM-' || lpad(nextval('van_remit_seq')::text, 4, '0')),
  load_id        uuid not null unique references van_loads(id),
  remitted_date  date not null,
  expected_cash  numeric(14,2) not null default 0,
  cash_received  numeric(14,2) not null default 0,
  variance       numeric(14,2) not null default 0,    -- cash received minus expected (negative = short)
  sold_pcs       integer not null default 0,
  returned_pcs   integer not null default 0,
  notes          text,
  created_by     uuid not null references users(id),
  created_at     timestamptz not null default now()
);

-- Invoices raised at remittance have no booking, trip or delivery behind them.
alter table invoices alter column so_id drop not null;
alter table invoices alter column trip_id drop not null;
alter table invoices alter column delivery_id drop not null;
alter table invoices add column if not exists van_remittance_id uuid references van_remittances(id);
alter table invoices add column if not exists van_warehouse_id uuid references locations(id);
create index if not exists invoices_van_remit_idx on invoices (van_remittance_id);
