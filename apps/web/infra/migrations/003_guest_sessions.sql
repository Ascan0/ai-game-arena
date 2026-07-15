create table if not exists arena_users (
  id text primary key,
  kind text not null check (kind = 'guest'),
  display_name text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists arena_sessions (
  id_hash text primary key,
  user_id text not null references arena_users(id) on delete cascade,
  created_at timestamptz not null,
  last_seen_at timestamptz not null,
  expires_at timestamptz not null
);

create index if not exists arena_sessions_expiry_idx
  on arena_sessions (expires_at);
