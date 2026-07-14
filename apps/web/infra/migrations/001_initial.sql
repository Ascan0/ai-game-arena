create table if not exists game_rooms (
  id text primary key,
  revision integer not null,
  is_public boolean not null default true,
  status text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null,
  payload jsonb not null
);

create index if not exists game_rooms_public_created_idx
  on game_rooms (is_public, created_at desc);
