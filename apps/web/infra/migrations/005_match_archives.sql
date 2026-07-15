create table if not exists match_archives (
  id text primary key,
  is_public boolean not null,
  host_user_id text,
  ended_at timestamptz not null,
  replay_verified boolean not null,
  payload jsonb not null
);

create index if not exists match_archives_public_ended_idx
  on match_archives (ended_at desc, id desc)
  where is_public = true;

create index if not exists match_archives_host_ended_idx
  on match_archives (host_user_id, ended_at desc, id desc)
  where host_user_id is not null;

create table if not exists match_participants (
  match_id text not null references match_archives(id) on delete cascade,
  user_id text not null,
  seat_id integer not null,
  primary key (match_id, user_id)
);

create index if not exists match_participants_user_idx
  on match_participants (user_id, match_id);

create table if not exists match_model_results (
  match_id text not null references match_archives(id) on delete cascade,
  seat_id integer not null,
  profile_id text not null,
  provider text not null,
  model text not null,
  role text not null,
  faction text not null,
  result text not null check (result in ('win', 'loss', 'draw')),
  calls integer not null,
  successful_calls integer not null,
  input_tokens integer not null,
  output_tokens integer not null,
  latency_ms integer not null,
  primary key (match_id, seat_id)
);

create index if not exists match_model_results_profile_idx
  on match_model_results (profile_id, match_id);
