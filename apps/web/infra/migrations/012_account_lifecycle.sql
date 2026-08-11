alter table arena_users
  add column if not exists email_verified_at timestamptz;

create table if not exists account_action_tokens (
  token_hash text primary key,
  user_id text not null references arena_users(id) on delete cascade,
  purpose text not null check (purpose in ('verify_email', 'reset_password')),
  created_at timestamptz not null,
  expires_at timestamptz not null,
  consumed_at timestamptz
);

create index if not exists account_action_tokens_user_purpose_idx
  on account_action_tokens (user_id, purpose, expires_at desc);

create index if not exists account_action_tokens_expiry_idx
  on account_action_tokens (expires_at)
  where consumed_at is null;
