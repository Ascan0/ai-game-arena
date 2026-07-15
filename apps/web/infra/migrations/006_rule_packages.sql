create table if not exists rule_packages (
  id text primary key,
  owner_user_id text not null,
  visibility text not null check (visibility in ('private', 'public')),
  latest_version integer not null,
  published_version integer,
  updated_at timestamptz not null,
  payload jsonb not null
);

create index if not exists rule_packages_owner_idx
  on rule_packages (owner_user_id, updated_at desc, id desc);

create index if not exists rule_packages_public_idx
  on rule_packages (updated_at desc, id desc)
  where visibility = 'public' and published_version is not null;

create table if not exists rule_package_versions (
  package_id text not null references rule_packages(id) on delete cascade,
  version integer not null,
  payload jsonb not null,
  created_at timestamptz not null,
  primary key (package_id, version)
);
