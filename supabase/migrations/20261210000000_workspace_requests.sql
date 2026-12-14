-- Workspace creation is reviewed by a platform administrator before provisioning.
create table if not exists public.workspace_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 2 and 60),
  timezone text not null default 'UTC',
  assistant_name text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewer_note text
);

create index if not exists workspace_requests_status_created_idx
  on public.workspace_requests (status, created_at desc);
create unique index if not exists workspace_requests_one_pending_per_user
  on public.workspace_requests (user_id) where status = 'pending';

-- People can belong to more than one workspace under the same sign-in.
drop index if exists public.memberships_one_workspace_per_user;

alter table public.workspace_requests enable row level security;
-- Access is through the server's service-role client and authenticated API routes only.
