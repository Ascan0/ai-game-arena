create table if not exists rate_limit_windows (
  scope text not null,
  actor_hash text not null,
  count integer not null check (count > 0),
  reset_at timestamptz not null,
  updated_at timestamptz not null,
  primary key (scope, actor_hash)
);

create index if not exists rate_limit_windows_expiry_idx
  on rate_limit_windows (reset_at);
