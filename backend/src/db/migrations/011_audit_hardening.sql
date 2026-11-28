-- D7: audit trail and load-number sequence.

-- Append-only record of who changed what. Written in the same transaction as the change itself.
create table audit_log (
  id          bigserial primary key,
  at          timestamptz not null default now(),
  actor_id    uuid references users(id),
  actor_name  text,
  action      text not null,
  entity_type text not null,
  entity_id   text,
  summary     text,
  data        jsonb,
  request_id  text
);
create index audit_log_at_idx     on audit_log (at desc, id desc);
create index audit_log_entity_idx on audit_log (entity_type, entity_id);
create index audit_log_actor_idx  on audit_log (actor_id, at desc);
create index audit_log_action_idx on audit_log (action, at desc);

create trigger audit_log_append_only before update or delete on audit_log
  for each row execute function d7_forbid_change();

-- Load numbers (LD-0001) were derived from COUNT(*)+1, which collides when two loads are confirmed at once.
create sequence load_number_seq start 1;
select setval('load_number_seq', greatest((select count(*) from trip_loads), 1), (select count(*) > 0 from trip_loads));

-- Housekeeping indexes for the new maintenance job and for the receivables queries.
create index if not exists refresh_tokens_expires_idx on refresh_tokens (expires_at);
create index if not exists refresh_tokens_revoked_idx on refresh_tokens (revoked_at) where revoked_at is not null;
create index if not exists invoices_due_idx on invoices (due_date) where status in ('OPEN','PARTIAL');
