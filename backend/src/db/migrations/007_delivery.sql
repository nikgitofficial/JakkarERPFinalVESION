-- D5: delivery confirmation and invoicing.
-- Delivered quantity (not ordered quantity) is what leaves truck stock and what is invoiced.

alter table stock_movements drop constraint stock_movements_movement_type_check;
alter table stock_movements add constraint stock_movements_movement_type_check
  check (movement_type in ('RECEIPT','ADJUSTMENT','TRANSFER','DELIVERY'));

create sequence delivery_number_seq start 1;
create sequence invoice_number_seq start 1;

-- One delivery record per booking. COMPLETE = all ordered quantities accepted,
-- PARTIAL = something short (reason per line), UNDELIVERED = nothing accepted.
create table trip_deliveries (
  id               uuid primary key default gen_random_uuid(),
  delivery_no      text not null unique default ('DL-' || lpad(nextval('delivery_number_seq')::text, 4, '0')),
  trip_id          uuid not null references trips(id),
  so_id            uuid not null references sales_orders(id),
  status           text not null check (status in ('COMPLETE','PARTIAL','UNDELIVERED')),
  received_by_name text,
  pod_ref          text,
  notes            text,
  confirmed_by     uuid not null references users(id),
  confirmed_at     timestamptz not null default now()
);
create unique index trip_deliveries_so_idx on trip_deliveries (so_id);
create index trip_deliveries_trip_idx on trip_deliveries (trip_id);

create table trip_delivery_lines (
  id            uuid primary key default gen_random_uuid(),
  delivery_id   uuid not null references trip_deliveries(id) on delete cascade,
  so_line_id    uuid not null references sales_order_lines(id),
  product_id    uuid not null references products(id),
  ordered_pcs   integer not null check (ordered_pcs > 0),
  entered_unit  text not null check (entered_unit in ('BOX','PACK','PCS')),
  entered_qty   integer not null check (entered_qty >= 0),
  pcs_per_unit  integer not null check (pcs_per_unit > 0),
  delivered_pcs integer not null check (delivered_pcs >= 0 and delivered_pcs <= ordered_pcs),
  reason        text,
  amount        numeric(14,2) not null default 0 check (amount >= 0),
  check (delivered_pcs = ordered_pcs or (reason is not null and length(trim(reason)) >= 3))
);
create index trip_delivery_lines_delivery_idx on trip_delivery_lines (delivery_id);

create table invoices (
  id          uuid primary key default gen_random_uuid(),
  invoice_no  text not null unique default ('INV-' || lpad(nextval('invoice_number_seq')::text, 4, '0')),
  delivery_id uuid not null unique references trip_deliveries(id),
  so_id       uuid not null references sales_orders(id),
  customer_id uuid not null references customers(id),
  trip_id     uuid not null references trips(id),
  status      text not null default 'OPEN' check (status in ('OPEN','PARTIAL','PAID','VOID')),
  total       numeric(14,2) not null check (total >= 0),
  paid        numeric(14,2) not null default 0 check (paid >= 0 and paid <= total),
  issued_at   timestamptz not null default now(),
  due_date    date,
  created_by  uuid not null references users(id)
);
create index invoices_customer_idx on invoices (customer_id, issued_at desc);
create index invoices_status_idx on invoices (status, issued_at desc);

create table invoice_lines (
  id         uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references invoices(id) on delete cascade,
  product_id uuid not null references products(id),
  unit       text not null check (unit in ('BOX','PACK','PCS')),
  qty        integer not null check (qty > 0),
  qty_pcs    integer not null check (qty_pcs > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  amount     numeric(14,2) not null check (amount >= 0)
);
create index invoice_lines_invoice_idx on invoice_lines (invoice_id);
