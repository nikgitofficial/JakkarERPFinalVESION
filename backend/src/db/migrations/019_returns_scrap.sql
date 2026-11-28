-- Purchase return to vendor, vendor credits, and scrap orders.

alter table purchase_order_lines  add column if not exists returned_pcs int not null default 0 check (returned_pcs >= 0);
alter table purchase_receipt_lines add column if not exists returned_pcs int not null default 0 check (returned_pcs >= 0);

create sequence if not exists purchase_return_seq start 1;
create table purchase_returns (
  id          uuid primary key default gen_random_uuid(),
  return_no   text not null unique default ('VR-' || lpad(nextval('purchase_return_seq')::text, 4, '0')),
  po_id       uuid not null references purchase_orders(id),
  supplier_id uuid not null references suppliers(id),
  location_id uuid not null references locations(id),      -- where the goods left from
  reason      text not null check (length(trim(reason)) >= 3),
  notes       text,
  credit_amount numeric(14,2) not null default 0,           -- applied against already billed goods
  created_by  uuid not null references users(id),
  created_at  timestamptz not null default now()
);
create index purchase_returns_po_idx on purchase_returns (po_id);
create table purchase_return_lines (
  id           uuid primary key default gen_random_uuid(),
  return_id    uuid not null references purchase_returns(id),
  po_line_id   uuid not null references purchase_order_lines(id),
  product_id   uuid not null references products(id),
  unit         text not null check (unit in ('BOX','PACK','PCS')),
  qty          int not null check (qty > 0),
  pcs_per_unit int not null check (pcs_per_unit > 0),
  qty_pcs      int not null check (qty_pcs > 0),
  movement_id  uuid references stock_movements(id)
);

-- A vendor credit is recorded as a payment of method CREDIT: it settles bills without cash.
alter table ap_payments drop constraint ap_payments_method_check;
alter table ap_payments add constraint ap_payments_method_check check (method in ('CASH','CHEQUE','BANK_TRANSFER','CREDIT'));

create sequence if not exists scrap_seq start 1;
create table scrap_orders (
  id           uuid primary key default gen_random_uuid(),
  scrap_no     text not null unique default ('SCRAP-' || lpad(nextval('scrap_seq')::text, 4, '0')),
  product_id   uuid not null references products(id),
  location_id  uuid not null references locations(id),
  unit         text not null check (unit in ('BOX','PACK','PCS')),
  qty          int not null check (qty > 0),
  reason       text not null check (length(trim(reason)) >= 3),
  source_ref   text,
  status       text not null default 'DRAFT' check (status in ('DRAFT','DONE','CANCELLED')),
  movement_id  uuid references stock_movements(id),
  created_by   uuid not null references users(id),
  validated_by uuid references users(id),
  validated_at timestamptz,
  created_at   timestamptz not null default now()
);
create index scrap_orders_status_idx on scrap_orders (status, created_at desc);
