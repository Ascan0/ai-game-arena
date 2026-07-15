alter table arena_users
  add column if not exists email_normalized text,
  add column if not exists password_hash text;

alter table arena_users
  drop constraint if exists arena_users_kind_check;

alter table arena_users
  add constraint arena_users_kind_check
  check (kind in ('guest', 'account'));

create unique index if not exists arena_users_email_unique_idx
  on arena_users (email_normalized)
  where email_normalized is not null;

alter table arena_sessions
  add column if not exists public_id text,
  add column if not exists user_agent text;

update arena_sessions
set public_id = substr(md5(id_hash || created_at::text), 1, 32)
where public_id is null;

update arena_sessions
set user_agent = '未知设备'
where user_agent is null;

alter table arena_sessions
  alter column public_id set not null,
  alter column user_agent set not null;

create unique index if not exists arena_sessions_public_id_idx
  on arena_sessions (public_id);
