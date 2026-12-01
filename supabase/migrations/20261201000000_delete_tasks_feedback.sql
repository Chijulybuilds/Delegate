-- Delegate · deleting tasks + beta feedback (run after 20261122000000_task_size.sql).
-- Safe to run more than once. Until it's run, the app keeps working; "Delete task" and "Send
-- feedback" just say the database needs this update.

-- ── 1. The owner can delete a task ─────────────────────────────────────────────────────────
-- Deleting a task removes it everywhere: its proof, its chat, its notifications and its history.
-- The history (task_events) is append-only, so this function lifts that guard for this one task,
-- the same way purge_organization() does for a whole workspace. The API then records one
-- "task deleted" entry (no task attached) so the deletion itself stays on the record.

create or replace function public.delete_task(p_task uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare
  n integer;
begin
  perform set_config('delegate.allow_ledger_purge', 'on', true);
  delete from public.task_events where task_id = p_task;
  -- Proofs, comments and notifications go with it (on delete cascade); a recalled copy or
  -- original just loses its link (on delete set null).
  delete from public.tasks where id = p_task;
  get diagnostics n = row_count;
  perform set_config('delegate.allow_ledger_purge', 'off', true);
  return n > 0;
end $$;

-- Only the server may call it.
revoke execute on function public.delete_task(uuid) from public, anon, authenticated;
grant execute on function public.delete_task(uuid) to service_role;

-- ── 2. Beta feedback ──────────────────────────────────────────────────────────────────────
-- What people tell us from the app (Feedback in the sidebar). Only the server reads and writes
-- it: row-level security is on with no policies, so browsers can't see anyone's feedback.

create table if not exists public.feedback (
  id          uuid primary key default gen_random_uuid(),
  org_id      uuid references public.organizations (id) on delete set null,
  user_id     uuid references public.profiles (id) on delete set null,
  role        text,
  kind        text not null check (kind in ('idea', 'problem', 'praise', 'other')),
  rating      smallint check (rating between 1 and 5),
  message     text not null check (char_length(message) between 1 and 4000),
  page        text,
  user_agent  text,
  created_at  timestamptz not null default now()
);
create index if not exists feedback_created_idx on public.feedback (created_at desc);
alter table public.feedback enable row level security;

-- Let the API see the new function and table straight away.
notify pgrst, 'reload schema';
