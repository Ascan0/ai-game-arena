alter table rule_packages
  add column if not exists published_at timestamptz,
  add column if not exists player_count integer not null default 12 check (player_count between 6 and 18);

update rule_packages
set published_at = updated_at
where visibility = 'public' and published_version is not null and published_at is null;

create index if not exists rule_packages_creative_hall_idx
  on rule_packages (published_at desc, id desc)
  where visibility = 'public' and published_version is not null;
