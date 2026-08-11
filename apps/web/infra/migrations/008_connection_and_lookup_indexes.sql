create index if not exists arena_sessions_user_id_idx
  on arena_sessions (user_id, last_seen_at desc);

create index if not exists llm_turn_jobs_room_id_idx
  on llm_turn_jobs (room_id);
