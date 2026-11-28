-- D7: returns, write-offs and the quarantine location.
-- Returns never overwrite earlier records: every return is a new, append-only document that
-- references the trip or invoice it relates to, and moves stock through the same ledger as everything else.

alter table locations drop constraint locations_type_check;
alter table locations add constraint locations_type_check
  check (type in ('WAREHOUSE','VEHICLE','QUARANTINE'));

alter table stock_movements drop constraint stock_movements_movement_type_check;
alter table stock_movements add constraint stock_movements_movement_type_check
  check (movement_type in ('RECEIPT','ADJUSTMENT','TRANSFER','DELIVERY','RETURN','WRITE_OFF'));

-- Damaged and expired goods wait here until they are written off or released by a transfer.
insert into locations (code, name, type) values ('QUAR', 'Quarantine', 'QUARANTINE')
  on conflict (code) do nothing;

create sequence return_number_seq start 1;

-- TRUCK_RETURN    goods come back on the truck at the end of a trip (undelivered, rejected, unsold)
-- CUSTOMER_RETURN goods a customer sends back after an invoice was issued
-- WRITE_OFF       goods removed from stock for good (from a truck of a trip, or out of quarantine)
create table returns (
  id          uuid primary key default gen_random_uuid(),
  return_no   text not null unique default ('RT-' || lpad(nextval('return_number_seq')::text, 4, '0')),
  kind        text not null check (kind in ('TRUCK_RETURN','CUSTOMER_RETURN','WRITE_OFF')),
  trip_id     uuid references trips(id),
  invoice_id  uuid references invoices(id),
  customer_id uuid references customers(id),
  reason      text not null check (length(trim(reason)) >= 3),
  notes       text,
  created_by  uuid not null references users(id),
  created_at  timestamptz not null default now(),
  check (kind <> 'TRUCK_RETURN' or trip_id is not null),
  check (kind <> 'CUSTOMER_RETURN' or (invoice_id is not null and customer_id is not null))
);
create index returns_trip_idx     on returns (trip_id) where trip_id is not null;
create index returns_invoice_idx  on returns (invoice_id) where invoice_id is not null;
create index returns_customer_idx on returns (customer_id, created_at desc) where customer_id is not null;
create index returns_created_idx  on returns (created_at desc);

-- Quantities are snapshotted in the entered unit and in PCS, like the stock ledger.
create table return_lines (
  id               uuid primary key default gen_random_uuid(),
  return_id        uuid not null references returns(id),
  product_id       uuid not null references products(id),
  disposition      text not null check (disposition in ('GOOD','DAMAGED','EXPIRED','WRITTEN_OFF')),
  entered_unit     text not null check (entered_unit in ('BOX','PACK','PCS')),
  entered_qty      integer not null check (entered_qty > 0),
  pcs_per_unit     integer not null check (pcs_per_unit > 0),
  qty_pcs          integer not null check (qty_pcs > 0),
  invoice_line_id  uuid references invoice_lines(id),
  from_location_id uuid references locations(id),
  to_location_id   uuid references locations(id),
  out_movement_id  uuid references stock_movements(id),
  in_movement_id   uuid references stock_movements(id),
  check (from_location_id is not null or to_location_id is not null)
);
create index return_lines_return_idx  on return_lines (return_id);
create index return_lines_product_idx on return_lines (product_id);
create index return_lines_invline_idx on return_lines (invoice_line_id) where invoice_line_id is not null;

create or replace function d7_forbid_change() returns trigger as $$
begin
  raise exception '% is append-only; record a new document instead', tg_table_name;
end; $$ language plpgsql;

create trigger returns_append_only before update or delete on returns
  for each row execute function d7_forbid_change();
create trigger return_lines_append_only before update or delete on return_lines
  for each row execute function d7_forbid_change();
