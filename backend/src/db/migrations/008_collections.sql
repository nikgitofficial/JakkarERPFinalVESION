-- D6: collections and receivables.
-- A payment is applied to one or more invoices. An invoice's paid amount and status always follow from
-- the allocations of POSTED payments. A mistaken payment is voided with a reason, never edited or deleted.

create sequence collection_number_seq start 1;

create table payments (
  id            uuid primary key default gen_random_uuid(),
  receipt_no    text not null unique default ('OR-' || lpad(nextval('collection_number_seq')::text, 4, '0')),
  customer_id   uuid not null references customers(id),
  method        text not null check (method in ('CASH','CHEQUE','BANK_TRANSFER')),
  amount        numeric(14,2) not null check (amount > 0),
  reference_no  text,                                     -- cheque number or transfer reference
  received_date date not null default current_date,
  trip_id       uuid references trips(id),                -- set when collected on the road
  notes         text,
  status        text not null default 'POSTED' check (status in ('POSTED','VOID')),
  void_reason   text,
  voided_by     uuid references users(id),
  voided_at     timestamptz,
  received_by   uuid not null references users(id),       -- the collector / cashier
  created_at    timestamptz not null default now(),
  check (method = 'CASH' or (reference_no is not null and length(trim(reference_no)) > 0)),
  check (status <> 'VOID' or (void_reason is not null and length(trim(void_reason)) >= 3))
);
create index payments_customer_idx on payments (customer_id, created_at desc);
create index payments_status_idx on payments (status, created_at desc);
create index payments_trip_idx on payments (trip_id) where trip_id is not null;

create table payment_allocations (
  id         uuid primary key default gen_random_uuid(),
  payment_id uuid not null references payments(id),
  invoice_id uuid not null references invoices(id),
  amount     numeric(14,2) not null check (amount > 0),
  unique (payment_id, invoice_id)
);
create index payment_allocations_invoice_idx on payment_allocations (invoice_id);

create or replace function forbid_payment_delete() returns trigger as $$
begin
  raise exception 'payments are never deleted; void them with a reason instead';
end; $$ language plpgsql;

create trigger payments_no_delete before delete on payments
  for each row execute function forbid_payment_delete();
create trigger payment_allocations_no_delete before delete on payment_allocations
  for each row execute function forbid_payment_delete();
