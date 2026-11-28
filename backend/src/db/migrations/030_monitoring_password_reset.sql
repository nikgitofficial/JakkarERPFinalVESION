-- Server errors, grouped by cause, so someone can see what is going wrong. And password reset links sent by email.
create table error_events (
  id uuid primary key default gen_random_uuid(),
  fingerprint text not null unique,
  message text not null,
  stack text,
  method text,
  path text,
  request_id text,
  occurrences int not null default 1,
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  last_notified_at timestamptz,
  resolved_at timestamptz,
  resolved_by uuid references users(id)
);
create index error_events_seen_idx on error_events (resolved_at, last_seen desc);

create table password_resets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references users(id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index password_resets_user_idx on password_resets (user_id);
