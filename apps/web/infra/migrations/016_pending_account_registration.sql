create table if not exists pending_account_registrations (
  token_hash text primary key,
  guest_user_id text not null references arena_users(id) on delete cascade,
  email_normalized text not null,
  display_name text not null,
  password_hash text not null,
  created_at timestamptz not null,
  expires_at timestamptz not null
);

create unique index if not exists pending_account_registrations_guest_idx
  on pending_account_registrations (guest_user_id);

create unique index if not exists pending_account_registrations_email_idx
  on pending_account_registrations (email_normalized);

create index if not exists pending_account_registrations_expiry_idx
  on pending_account_registrations (expires_at);
