create table if not exists llm_turn_jobs (
  id text primary key,
  room_id text not null references game_rooms(id) on delete cascade,
  seat_id integer not null,
  expected_game_version integer not null,
  status text not null check (status in ('pending', 'running', 'failed')),
  attempts integer not null default 0,
  available_at timestamptz not null,
  lease_owner text,
  lease_until timestamptz,
  last_error text,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create index if not exists llm_turn_jobs_claim_idx
  on llm_turn_jobs (status, available_at, created_at);
