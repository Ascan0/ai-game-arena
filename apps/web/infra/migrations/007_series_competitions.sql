create table if not exists series_competitions (
  id text primary key,
  owner_user_id text not null,
  is_public boolean not null,
  status text not null check (status in ('ready', 'running', 'completed')),
  revision integer not null,
  updated_at timestamptz not null,
  payload jsonb not null
);

create index if not exists series_owner_idx
  on series_competitions (owner_user_id, updated_at desc, id desc);

create index if not exists series_public_idx
  on series_competitions (updated_at desc, id desc)
  where is_public = true;
