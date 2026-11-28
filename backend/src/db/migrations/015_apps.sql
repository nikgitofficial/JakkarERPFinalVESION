-- Calendar, CRM pipeline and the branch list (Odoo-style apps).
create table calendar_events (
  id          uuid primary key default gen_random_uuid(),
  title       text not null,
  description text,
  location    text,
  start_at    timestamptz not null,
  end_at      timestamptz not null,
  all_day     boolean not null default false,
  owner_id    uuid not null references users(id),
  created_at  timestamptz not null default now(),
  check (end_at >= start_at)
);
create index calendar_events_start_idx on calendar_events (start_at, end_at);
create table calendar_attendees (
  event_id uuid not null references calendar_events(id) on delete cascade,
  user_id  uuid not null references users(id),
  primary key (event_id, user_id)
);
create index calendar_attendees_user_idx on calendar_attendees (user_id);

create table crm_stages (
  id       uuid primary key default gen_random_uuid(),
  name     text not null unique,
  position int not null,
  is_won   boolean not null default false
);
insert into crm_stages (name, position, is_won) values ('New', 1, false), ('Qualified', 2, false), ('Proposition', 3, false), ('Won', 4, true);

create table crm_opportunities (
  id               uuid primary key default gen_random_uuid(),
  title            text not null,
  customer_name    text,
  email            text,
  phone            text,
  expected_revenue numeric(14,2) not null default 0,
  priority         int not null default 0 check (priority between 0 and 3),
  stage_id         uuid not null references crm_stages(id),
  owner_id         uuid not null references users(id),
  expected_close   date,
  notes            text,
  status           text not null default 'OPEN' check (status in ('OPEN','WON','LOST')),
  lost_reason      text,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
create index crm_opps_stage_idx on crm_opportunities (stage_id, status);

insert into setup_items (kind, code, name, details) values ('branches', 'DAVAO', 'Davao Branch', '{"address":""}'::jsonb);
