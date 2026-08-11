create table if not exists platform_usage_daily (
  user_id text not null,
  usage_date date not null,
  turns_started integer not null default 0 check (turns_started >= 0),
  reserved_tokens bigint not null default 0 check (reserved_tokens >= 0),
  charged_tokens bigint not null default 0 check (charged_tokens >= 0),
  updated_at timestamptz not null,
  primary key (user_id, usage_date)
);

create table if not exists platform_usage_reservations (
  id text primary key,
  user_id text not null,
  usage_date date not null,
  reserved_tokens bigint not null check (reserved_tokens > 0),
  status text not null check (status in ('active', 'settled', 'cancelled')),
  charged_tokens bigint not null default 0 check (charged_tokens >= 0),
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create index if not exists platform_usage_reservations_user_date_idx
  on platform_usage_reservations (user_id, usage_date, created_at desc);

create index if not exists platform_usage_reservations_active_idx
  on platform_usage_reservations (updated_at)
  where status = 'active';
