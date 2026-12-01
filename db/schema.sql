-- Basil & Brass RSVP agent schema (Postgres / Neon). Safe to run more than once.

create table if not exists runs (
  id uuid primary key default gen_random_uuid(),
  event_id text not null,
  event_name text not null,
  venue_capacity int not null check (venue_capacity > 0),
  host_email text not null,
  reminder_gap_minutes int not null check (reminder_gap_minutes > 0),
  rsvp_window_minutes int not null check (rsvp_window_minutes > 0),
  sandbox boolean not null default false,
  clock_offset_ms bigint not null default 0,
  status text not null default 'ACTIVE' check (status in ('ACTIVE','CLOSED','HALTED')),
  file_sha256 text not null,
  file_name text,
  warnings jsonb not null default '[]',
  started_at timestamptz not null default now(),
  close_at timestamptz not null,
  closed_at timestamptz,
  final_report_text text,
  final_report_json jsonb,
  halt_reason text,
  lock_until timestamptz,
  created_at timestamptz not null default now(),
  check (sandbox or clock_offset_ms = 0)
);

create table if not exists guests (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references runs(id) on delete cascade,
  guest_id text not null,
  name text not null,
  email text not null,
  email_norm text not null,
  vip boolean not null,
  row_number int not null,
  reply_token text not null unique,
  state text not null default 'AWAITING_REPLY' check (state in
    ('AWAITING_REPLY','CLARIFICATION_SENT','ATTENDING_INTENT','DECLINED_INTENT','OPTED_OUT','UNRESOLVED')),
  plus_ones int not null default 0 check (plus_ones between 0 and 10),
  dietary jsonb not null default '[]',
  attending_since timestamptz,
  first_reply_at timestamptz,
  last_reply_at timestamptz,
  reminders_sent int not null default 0 check (reminders_sent between 0 and 2),
  clarifications_sent int not null default 0 check (clarifications_sent between 0 and 1),
  final_status text check (final_status in ('ATTENDING','DECLINED','WAITLISTED','NO_REPLY')),
  final_party int,
  note text,
  unique (run_id, guest_id),
  unique (run_id, email_norm)
);
create index if not exists guests_run_idx on guests(run_id);

create table if not exists inbound_messages (
  id uuid primary key default gen_random_uuid(),
  message_key text not null unique,
  run_id uuid references runs(id) on delete cascade,
  guest_pk uuid references guests(id) on delete cascade,
  from_email text,
  subject text,
  body_text text,
  cleaned_text text,
  received_at timestamptz not null,
  source text not null default 'email',
  status text not null default 'pending' check (status in ('pending','processed','ignored','failed')),
  ignore_reason text,
  interpretation jsonb,
  interpreted_by text,
  attempts int not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists inbound_run_idx on inbound_messages(run_id, status);

create table if not exists outbound_emails (
  id uuid primary key default gen_random_uuid(),
  run_id uuid references runs(id) on delete cascade,
  guest_pk uuid references guests(id) on delete cascade,
  kind text not null,
  dedupe_key text not null unique,
  to_email text not null,
  reply_to text,
  subject text not null,
  body_text text not null,
  status text not null default 'queued' check (status in ('queued','sending','sent','captured','blocked','failed')),
  attempts int not null default 0,
  last_error text,
  provider_message_id text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index if not exists outbound_status_idx on outbound_emails(status);
create index if not exists outbound_run_idx on outbound_emails(run_id);

create table if not exists upload_rejections (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  file_name text,
  event_id text,
  host_email text,
  errors jsonb not null
);

create table if not exists system_state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists rate_limits (
  bucket text not null,
  window_start timestamptz not null,
  count int not null default 0,
  primary key (bucket, window_start)
);

-- Safety gate 1: an email can only go to the run's host or one of the run's guests (never the caterer).
create or replace function trg_outbound_guard() returns trigger language plpgsql as $$
declare r runs%rowtype; g guests%rowtype;
begin
  if new.run_id is null then
    if new.kind <> 'upload_rejected' then raise exception 'only rejection emails may have no run'; end if;
    return new;
  end if;
  select * into r from runs where id = new.run_id;
  if not (new.subject like '[' || r.event_id || ']%') then
    raise exception 'subject must start with [%]', r.event_id;
  end if;
  if new.guest_pk is null then
    if lower(new.to_email) <> lower(r.host_email) then raise exception 'recipient not allowed: %', new.to_email; end if;
    return new;
  end if;
  select * into g from guests where id = new.guest_pk and run_id = new.run_id;
  if not found or lower(new.to_email) <> g.email_norm then raise exception 'recipient not allowed: %', new.to_email; end if;
  -- Safety gate 2: declined, opted-out or unresolved guests are never emailed again.
  if g.state in ('DECLINED_INTENT','OPTED_OUT','UNRESOLVED') then
    raise exception 'guest % may not be emailed (state %)', g.guest_id, g.state;
  end if;
  return new;
end $$;

drop trigger if exists outbound_guard on outbound_emails;
create trigger outbound_guard before insert on outbound_emails for each row execute function trg_outbound_guard();

alter table outbound_emails add column if not exists claimed_at timestamptz;
