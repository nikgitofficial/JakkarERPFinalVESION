-- D3: Routes and trips.
-- A route is a reusable territory. A trip is one actual run of a route on a date, with a vehicle and crew.
-- Nothing here moves stock: loading and truck inventory come in D4.

create sequence trip_number_seq start 1;

create table routes (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,
  name          text not null,
  area          text,                                      -- territory label, matches customers.area
  warehouse_id  uuid not null references locations(id),    -- where this route's goods are loaded
  vehicle_id    uuid references locations(id),             -- usual vehicle (a VEHICLE location)
  driver_name   text,
  salesman_name text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- Ordered customer stops. A customer belongs to one route.
create table route_stops (
  route_id    uuid not null references routes(id) on delete cascade,
  customer_id uuid not null references customers(id),
  seq         integer not null check (seq > 0),
  primary key (route_id, customer_id)
);
create unique index route_stops_customer_idx on route_stops (customer_id);

-- DRAFT -> SCHEDULED (loading list released to the warehouse). LOADING, DISPATCHED and COMPLETED are used from D4 and D5.
create table trips (
  id            uuid primary key default gen_random_uuid(),
  trip_no       text not null unique default ('TR-' || lpad(nextval('trip_number_seq')::text, 4, '0')),
  route_id      uuid not null references routes(id),
  trip_date     date not null,
  warehouse_id  uuid not null references locations(id),
  vehicle_id    uuid references locations(id),
  driver_name   text,
  salesman_name text,
  status        text not null default 'DRAFT'
                check (status in ('DRAFT','SCHEDULED','LOADING','DISPATCHED','COMPLETED','CANCELLED')),
  notes         text,
  created_by    uuid not null references users(id),
  released_at   timestamptz,
  cancelled_at  timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index trips_date_idx on trips (trip_date desc, created_at desc);
create index trips_vehicle_idx on trips (vehicle_id, trip_date);

-- Approved bookings on a trip. stop_no is copied from the route when the booking is added.
-- is_active turns false when a trip is cancelled, which frees the booking for a new trip and keeps the history.
create table trip_orders (
  id         uuid primary key default gen_random_uuid(),
  trip_id    uuid not null references trips(id) on delete cascade,
  so_id      uuid not null references sales_orders(id),
  stop_no    integer not null check (stop_no > 0),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index trip_orders_active_so_idx on trip_orders (so_id) where is_active;
create index trip_orders_trip_idx on trip_orders (trip_id);
