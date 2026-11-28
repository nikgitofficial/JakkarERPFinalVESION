-- D7: credit notes and end-of-trip reconciliation.

-- ---- Credit notes ---------------------------------------------------------------------
-- A credit note reduces what a customer owes on one invoice (goods returned, price corrected).
-- It is never edited or deleted; a mistaken credit note is voided with a reason.

alter table invoices add column credited numeric(14,2) not null default 0 check (credited >= 0);
alter table invoices add constraint invoices_settled_check check (paid + credited <= total);
alter table invoices drop constraint invoices_status_check;
alter table invoices add constraint invoices_status_check
  check (status in ('OPEN','PARTIAL','PAID','CREDITED','VOID'));

create sequence credit_note_seq start 1;

create table credit_notes (
  id          uuid primary key default gen_random_uuid(),
  credit_no   text not null unique default ('CN-' || lpad(nextval('credit_note_seq')::text, 4, '0')),
  invoice_id  uuid not null references invoices(id),
  customer_id uuid not null references customers(id),
  return_id   uuid references returns(id),
  reason      text not null check (length(trim(reason)) >= 3),
  amount      numeric(14,2) not null check (amount > 0),
  status      text not null default 'POSTED' check (status in ('POSTED','VOID')),
  void_reason text,
  voided_by   uuid references users(id),
  voided_at   timestamptz,
  issued_by   uuid not null references users(id),
  issued_at   timestamptz not null default now(),
  check (status <> 'VOID' or (void_reason is not null and length(trim(void_reason)) >= 3))
);
create index credit_notes_invoice_idx  on credit_notes (invoice_id);
create index credit_notes_customer_idx on credit_notes (customer_id, issued_at desc);
create index credit_notes_status_idx   on credit_notes (status, issued_at desc);

create table credit_note_lines (
  id              uuid primary key default gen_random_uuid(),
  credit_note_id  uuid not null references credit_notes(id),
  invoice_line_id uuid not null references invoice_lines(id),
  product_id      uuid not null references products(id),
  unit            text not null check (unit in ('BOX','PACK','PCS')),
  qty             integer not null check (qty > 0),
  qty_pcs         integer not null check (qty_pcs > 0),
  amount          numeric(14,2) not null check (amount >= 0)
);
create index credit_note_lines_note_idx on credit_note_lines (credit_note_id);
create index credit_note_lines_line_idx on credit_note_lines (invoice_line_id);

create or replace function d7_forbid_delete() returns trigger as $$
begin
  raise exception '% rows are never deleted; void them with a reason instead', tg_table_name;
end; $$ language plpgsql;

create trigger credit_notes_no_delete before delete on credit_notes
  for each row execute function d7_forbid_delete();
create trigger credit_note_lines_append_only before update or delete on credit_note_lines
  for each row execute function d7_forbid_change();

-- ---- Trip reconciliation --------------------------------------------------------------
-- Stock: loaded - delivered - returned good - returned damaged - written off = unaccounted.
-- Cash:  cash collected on the trip against cash remitted to Finance.
-- A trip is only closed (COMPLETED) once every difference has a written explanation.

create table trip_reconciliations (
  trip_id           uuid primary key references trips(id),
  status            text not null default 'OPEN' check (status in ('OPEN','CLOSED')),
  cash_expected     numeric(14,2) check (cash_expected is null or cash_expected >= 0),
  cash_remitted     numeric(14,2) check (cash_remitted is null or cash_remitted >= 0),
  cash_explanation  text,
  cash_recorded_by  uuid references users(id),
  cash_recorded_at  timestamptz,
  notes             text,
  closed_by         uuid references users(id),
  closed_at         timestamptz,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  check (status <> 'CLOSED' or (closed_by is not null and closed_at is not null))
);
create index trip_reconciliations_status_idx on trip_reconciliations (status, closed_at desc);

-- One row per product on the trip. Explanations are typed while the trip is open;
-- the figures are frozen into the row when the trip is closed.
create table trip_reconciliation_lines (
  trip_id              uuid not null references trips(id),
  product_id           uuid not null references products(id),
  explanation          text,
  loaded_pcs           integer,
  delivered_pcs        integer,
  returned_good_pcs    integer,
  returned_damaged_pcs integer,
  written_off_pcs      integer,
  variance_pcs         integer,
  updated_by           uuid references users(id),
  updated_at           timestamptz not null default now(),
  primary key (trip_id, product_id)
);

create trigger trip_reconciliations_no_delete before delete on trip_reconciliations
  for each row execute function d7_forbid_delete();
create trigger trip_reconciliation_lines_no_delete before delete on trip_reconciliation_lines
  for each row execute function d7_forbid_delete();
