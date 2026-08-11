alter table llm_turn_jobs
  add column if not exists kind text not null default 'model_turn';

alter table llm_turn_jobs
  drop constraint if exists llm_turn_jobs_kind_check;

alter table llm_turn_jobs
  add constraint llm_turn_jobs_kind_check
  check (kind in ('model_turn', 'generic_timeout'));

create index if not exists llm_turn_jobs_kind_claim_idx
  on llm_turn_jobs (kind, status, available_at, created_at);
