-- Setup (master data) lists: banks, departments, tax profiles and similar reference lists that other modules can pick from.
-- One table holds them all; "kind" says which list a row belongs to and "details" holds the few extra fields that list needs.
create table setup_items (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null,
  code       text not null,
  name       text not null,
  details    jsonb not null default '{}'::jsonb,
  is_active  boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (kind, code)
);
create index setup_items_kind_idx on setup_items (kind, is_active, name);
