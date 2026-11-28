-- Inventory is always kept in the base unit (PCS). BOX / PACK are entry units only.
-- 1 PACK = pcs_per_pack PCS ; 1 BOX = packs_per_box x pcs_per_pack PCS.

create table products (
  id                uuid primary key default gen_random_uuid(),
  sku               text not null unique,
  name              text not null,
  category          text,
  pcs_per_pack      integer not null default 1 check (pcs_per_pack >= 1),
  packs_per_box     integer not null default 1 check (packs_per_box >= 1),
  reorder_level_pcs integer not null default 0 check (reorder_level_pcs >= 0),
  cost_price        numeric(12,2) not null default 0 check (cost_price >= 0), -- per BOX
  is_active         boolean not null default true,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
create index products_name_idx on products (lower(name));

-- A location is where stock physically sits. VEHICLE is used from phase D4 (truck / van stock).
create table locations (
  id         uuid primary key default gen_random_uuid(),
  code       text not null unique,
  name       text not null,
  type       text not null default 'WAREHOUSE' check (type in ('WAREHOUSE','VEHICLE')),
  is_active  boolean not null default true,
  created_at timestamptz not null default now()
);

-- Current balance per product and location (always PCS). Never negative.
create table stock_balances (
  product_id  uuid not null references products(id),
  location_id uuid not null references locations(id),
  qty_pcs     integer not null default 0 check (qty_pcs >= 0),
  updated_at  timestamptz not null default now(),
  primary key (product_id, location_id)
);

-- Append-only ledger. Entered unit and conversion are snapshotted so history survives packaging changes.
create table stock_movements (
  id             uuid primary key default gen_random_uuid(),
  product_id     uuid not null references products(id),
  location_id    uuid not null references locations(id),
  movement_type  text not null check (movement_type in ('RECEIPT','ADJUSTMENT','TRANSFER')),
  direction      text not null check (direction in ('IN','OUT')),
  entered_unit   text not null check (entered_unit in ('BOX','PACK','PCS')),
  entered_qty    integer not null check (entered_qty > 0),
  pcs_per_unit   integer not null check (pcs_per_unit > 0),
  qty_pcs        integer not null check (qty_pcs > 0),
  balance_after  integer not null check (balance_after >= 0),
  reference_type text,
  reference_no   text,
  reason         text,
  transfer_id    uuid,
  created_by     uuid not null references users(id),
  created_at     timestamptz not null default now()
);
create index stock_movements_product_idx  on stock_movements (product_id, created_at desc);
create index stock_movements_location_idx on stock_movements (location_id, created_at desc);
create index stock_movements_created_idx  on stock_movements (created_at desc);

create or replace function forbid_ledger_changes() returns trigger as $$
begin
  raise exception 'stock_movements is append-only; post a new adjustment instead';
end; $$ language plpgsql;

create trigger stock_movements_no_update before update or delete on stock_movements
  for each row execute function forbid_ledger_changes();
