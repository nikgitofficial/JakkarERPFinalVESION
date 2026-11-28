-- Generic business documents (purchase requests, quotations, vouchers, stock reports and similar).
-- doc_type says which screen a document belongs to; the fields that differ per type live in details and lines.
-- DRAFT -> APPROVED -> POSTED (accounting documents only), or CANCELLED.
create table documents (
  id            uuid primary key default gen_random_uuid(),
  doc_type      text not null,
  doc_no        text not null,
  doc_date      date not null default current_date,
  status        text not null default 'DRAFT' check (status in ('DRAFT','APPROVED','POSTED','CANCELLED')),
  party         text,
  amount        numeric(14,2) not null default 0,
  remarks       text,
  details       jsonb not null default '{}'::jsonb,
  lines         jsonb not null default '[]'::jsonb,
  cancel_reason text,
  created_by    uuid not null references users(id),
  approved_by   uuid references users(id),
  approved_at   timestamptz,
  posted_by     uuid references users(id),
  posted_at     timestamptz,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (doc_type, doc_no)
);
create index documents_type_idx on documents (doc_type, doc_date desc, created_at desc);
create index documents_status_idx on documents (status, doc_type);

-- One running number per document type (PR-0001, PR-0002, ...). The upsert locks the row, so two people saving at once get different numbers.
create table doc_counters (
  doc_type text primary key,
  last_no  integer not null default 0
);
