-- Procurement department joins the role list.
alter table users drop constraint users_role_check;
alter table users add constraint users_role_check
  check (role in ('admin','procurement','warehouse','sales','logistics','finance','management'));

create sequence po_number_seq start 1;
create sequence receipt_number_seq start 1;

create table suppliers (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,
  name          text not null,
  contact_name  text,
  phone         text,
  email         text,
  address       text,
  payment_terms text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- DRAFT -> ORDERED -> PARTIAL -> RECEIVED. A partly delivered order can be CLOSED short; an unreceived one CANCELLED.
create table purchase_orders (
  id            uuid primary key default gen_random_uuid(),
  po_no         text not null unique default ('PO-' || lpad(nextval('po_number_seq')::text, 4, '0')),
  supplier_id   uuid not null references suppliers(id),
  location_id   uuid not null references locations(id),   -- warehouse that will receive the goods
  status        text not null default 'DRAFT' check (status in ('DRAFT','ORDERED','PARTIAL','RECEIVED','CLOSED','CANCELLED')),
  expected_date date,
  notes         text,
  created_by    uuid not null references users(id),
  ordered_at    timestamptz,
  closed_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index purchase_orders_status_idx on purchase_orders (status, created_at desc);
create index purchase_orders_supplier_idx on purchase_orders (supplier_id);

-- Price is per ordered unit (e.g. PHP 480 per BOX). Conversion is snapshotted like the stock ledger.
create table purchase_order_lines (
  id            uuid primary key default gen_random_uuid(),
  po_id         uuid not null references purchase_orders(id) on delete cascade,
  product_id    uuid not null references products(id),
  unit          text not null check (unit in ('BOX','PACK','PCS')),
  qty           integer not null check (qty > 0),
  pcs_per_unit  integer not null check (pcs_per_unit > 0),
  qty_pcs       integer not null check (qty_pcs > 0),
  unit_price    numeric(12,2) not null check (unit_price >= 0),
  received_pcs  integer not null default 0 check (received_pcs >= 0 and received_pcs <= qty_pcs),
  unique (po_id, product_id)
);

create table purchase_receipts (
  id           uuid primary key default gen_random_uuid(),
  receipt_no   text not null unique default ('GR-' || lpad(nextval('receipt_number_seq')::text, 4, '0')),
  po_id        uuid not null references purchase_orders(id),
  delivery_ref text,              -- supplier's delivery document number
  notes        text,
  received_by  uuid not null references users(id),
  received_at  timestamptz not null default now()
);
create index purchase_receipts_po_idx on purchase_receipts (po_id);

create table purchase_receipt_lines (
  id          uuid primary key default gen_random_uuid(),
  receipt_id  uuid not null references purchase_receipts(id) on delete cascade,
  po_line_id  uuid not null references purchase_order_lines(id),
  product_id  uuid not null references products(id),
  unit        text not null,
  qty         integer not null check (qty > 0),
  qty_pcs     integer not null check (qty_pcs > 0),
  movement_id uuid not null references stock_movements(id)
);
