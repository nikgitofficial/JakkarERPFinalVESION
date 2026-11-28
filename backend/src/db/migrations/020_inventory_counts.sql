-- Inventory adjustment (count) sessions: choose a place and scope, count, compare, then validate.
create sequence if not exists inventory_count_seq start 1;
create table inventory_counts (
  id           uuid primary key default gen_random_uuid(),
  count_no     text not null unique default ('CNT-' || lpad(nextval('inventory_count_seq')::text, 4, '0')),
  location_id  uuid not null references locations(id),
  scope        text not null check (scope in ('ALL','CATEGORY','PRODUCT')),
  category     text,
  product_id   uuid references products(id),
  cutoff_date  date not null,
  status       text not null default 'IN_PROGRESS' check (status in ('IN_PROGRESS','DONE','CANCELLED')),
  notes        text,
  created_by   uuid not null references users(id),
  validated_by uuid references users(id),
  validated_at timestamptz,
  created_at   timestamptz not null default now()
);
create index inventory_counts_status_idx on inventory_counts (status, created_at desc);

create table inventory_count_lines (
  id              uuid primary key default gen_random_uuid(),
  count_id        uuid not null references inventory_counts(id),
  product_id      uuid not null references products(id),
  theoretical_pcs int not null,                 -- what the system said when the count started
  counted_pcs     int check (counted_pcs >= 0), -- null until counted
  unique (count_id, product_id)
);
