-- Crew and picklist flow.
-- A salesman has a standing team: route, truck, driver and helper. A booking picks the salesman and copies that team,
-- so no separate trip or loading step is needed. Approved bookings are grouped into a picklist per salesman and date.

alter table locations add column if not exists model    text;
alter table locations add column if not exists plate_no text;

create table drivers (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  name       text not null,
  phone      text,
  license_no text,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create table helpers (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  name       text not null,
  phone      text,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create table salesmen (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  name       text not null,
  phone      text,
  route_id   uuid references routes(id),
  vehicle_id uuid references locations(id),
  driver_id  uuid references drivers(id),
  helper_id  uuid references helpers(id),
  user_id    uuid references users(id),           -- optional: the login of this salesman
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- The team that applied when the booking was saved. Later changes to the salesman do not rewrite old bookings.
alter table sales_orders add column if not exists salesman_id uuid references salesmen(id);
alter table sales_orders add column if not exists route_id    uuid references routes(id);
alter table sales_orders add column if not exists vehicle_id  uuid references locations(id);
alter table sales_orders add column if not exists driver_id   uuid references drivers(id);
alter table sales_orders add column if not exists helper_id   uuid references helpers(id);
create index if not exists sales_orders_salesman_idx on sales_orders (salesman_id, requested_date);

-- The picklist run is kept in the existing trips table, one per salesman per date.
alter table trips add column if not exists salesman_id uuid references salesmen(id);
alter table trips add column if not exists driver_id   uuid references drivers(id);
alter table trips add column if not exists helper_id   uuid references helpers(id);
create index if not exists trips_salesman_idx on trips (salesman_id, trip_date);
