-- Serialize action-token issuance per account and enforce the one-active-token invariant.
delete from account_action_tokens older
using account_action_tokens newer
where older.user_id = newer.user_id
  and older.purpose = newer.purpose
  and older.consumed_at is null
  and newer.consumed_at is null
  and (older.created_at, older.token_hash) < (newer.created_at, newer.token_hash);

create unique index if not exists account_action_tokens_one_active_idx
  on account_action_tokens (user_id, purpose)
  where consumed_at is null;

create index if not exists arena_users_guest_cleanup_idx
  on arena_users (updated_at)
  where kind = 'guest';
