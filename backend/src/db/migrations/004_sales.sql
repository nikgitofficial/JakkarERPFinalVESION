-- D2: Customer booking and sales order.
-- A booking records demand only. It never moves stock and never creates accounting entries.

create sequence so_number_seq start 1;

create table price_levels (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  name       text not null,
  is_default boolean not null default false,
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

create table customers (
  id            uuid primary key default gen_random_uuid(),
  code          text not null unique,
  name          text not null,
  contact_name  text,
  phone         text,
  email         text,
  address       text,
  area          text,                                   -- delivery area / territory, used by route planning in D3
  price_level_id uuid not null references price_levels(id),
  credit_limit  numeric(14,2) check (credit_limit is null or credit_limit >= 0), -- null = no limit set
  payment_terms text,
  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);
create index customers_name_idx on customers (lower(name));
create index customers_area_idx on customers (lower(area));

-- Selling price per BOX for each price level. PACK and PCS prices are derived from the BOX price.
create table product_prices (
  product_id     uuid not null references products(id),
  price_level_id uuid not null references price_levels(id),
  box_price      numeric(12,2) not null check (box_price >= 0),
  updated_at     timestamptz not null default now(),
  primary key (product_id, price_level_id)
);

-- DRAFT -> APPROVED or REJECTED. Rejected is final: the record is kept and never reopened.
create table sales_orders (
  id             uuid primary key default gen_random_uuid(),
  so_no          text not null unique default ('SO-' || lpad(nextval('so_number_seq')::text, 4, '0')),
  customer_id    uuid not null references customers(id),
  price_level_id uuid not null references price_levels(id),  -- snapshot of the customer's level when saved
  status         text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','REJECTED')),
  requested_date date,
  notes          text,
  reject_reason  text,
  created_by     uuid not null references users(id),
  decided_by     uuid references users(id),
  decided_at     timestamptz,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  check (status <> 'REJECTED' or (reject_reason is not null and length(trim(reject_reason)) >= 3))
);
create index sales_orders_status_idx   on sales_orders (status, created_at desc);
create index sales_orders_customer_idx on sales_orders (customer_id);

-- Prices are per entered unit and snapshotted, like the stock ledger.
-- list_price comes from the price level; unit_price is after the line discount.
create table sales_order_lines (
  id           uuid primary key default gen_random_uuid(),
  so_id        uuid not null references sales_orders(id) on delete cascade,
  product_id   uuid not null references products(id),
  unit         text not null check (unit in ('BOX','PACK','PCS')),
  qty          integer not null check (qty > 0),
  pcs_per_unit integer not null check (pcs_per_unit > 0),
  qty_pcs      integer not null check (qty_pcs > 0),
  list_price   numeric(12,2) not null check (list_price >= 0),
  discount_pct numeric(5,2) not null default 0 check (discount_pct >= 0 and discount_pct <= 100),
  unit_price   numeric(12,2) not null check (unit_price >= 0),
  unique (so_id, product_id)
);
