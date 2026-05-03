-- ---------------------------------------------------------------------------
-- submission_queue
--
-- Persistent queue of mass-submission jobs. The Chrome extension inserts a
-- row per (user_id, target_url) it wants the cloud worker to fill + submit.
-- A database trigger fires the `dispatch-submission-queue` Edge Function on
-- INSERT, which in turn POSTs the work to the Node.js worker
-- (artifacts/api-server's /api/mass-submit endpoint).
--
-- Apply with the Supabase CLI:
--   supabase db push
-- or paste into the SQL editor in the Supabase dashboard.
-- ---------------------------------------------------------------------------

-- pg_net is required for HTTP calls from the trigger. supabase_functions is
-- the helper schema Supabase Database Webhooks use under the hood; it ships
-- preinstalled on every Supabase project.
create extension if not exists pg_net with schema extensions;

create table if not exists public.submission_queue (
  id           uuid primary key default gen_random_uuid(),

  -- Owning user. Matches the user_vaults / applications convention so RLS
  -- can be expressed as `auth.uid() = user_id`.
  user_id      uuid not null references auth.users(id) on delete cascade,

  -- Where to fill + submit. Constrained to http(s) at the database level so
  -- the worker never sees javascript:, file:, data: or similar URLs.
  target_url   text not null check (target_url ~* '^https?://'),

  -- Lifecycle. Kept as a checked text column instead of an enum so adding a
  -- new state later doesn't require an ALTER TYPE migration.
  status       text not null default 'pending'
                 check (status in ('pending','processing','completed','failed')),

  -- Which vault tab the URL targets. Singular form matches the existing
  -- `applications.domain` column ("Job" | "Rental" | "Startup" | "Freelance")
  -- so dashboards can join the two tables without translation.
  domain_type  text not null
                 check (domain_type in ('Job','Rental','Startup','Freelance')),

  -- Append-only log of worker events. Each entry is
  --   { "at": iso8601, "level": "info"|"warn"|"error", "message": text, ... }
  logs         jsonb not null default '[]'::jsonb,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

create index if not exists submission_queue_user_status_idx
  on public.submission_queue (user_id, status, created_at desc);

create index if not exists submission_queue_status_idx
  on public.submission_queue (status)
  where status in ('pending','processing');

-- Keep updated_at fresh on every UPDATE.
create or replace function public.submission_queue_set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists submission_queue_set_updated_at on public.submission_queue;
create trigger submission_queue_set_updated_at
  before update on public.submission_queue
  for each row execute function public.submission_queue_set_updated_at();

-- ---------------------------------------------------------------------------
-- Row Level Security
--
-- A user can read, insert, and update their own queue rows. The Edge
-- Function uses the service-role key, which bypasses RLS, so it can flip
-- statuses regardless of policy.
-- ---------------------------------------------------------------------------
alter table public.submission_queue enable row level security;

drop policy if exists "submission_queue_self_select" on public.submission_queue;
create policy "submission_queue_self_select"
  on public.submission_queue for select
  using (auth.uid() = user_id);

drop policy if exists "submission_queue_self_insert" on public.submission_queue;
create policy "submission_queue_self_insert"
  on public.submission_queue for insert
  with check (auth.uid() = user_id);

drop policy if exists "submission_queue_self_update" on public.submission_queue;
create policy "submission_queue_self_update"
  on public.submission_queue for update
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- INSERT trigger -> dispatch-submission-queue Edge Function
--
-- !!! READ BEFORE APPLYING !!!
--
-- The trigger below uses Supabase's built-in supabase_functions.http_request
-- helper. It POSTs the standard webhook envelope to the Edge Function and
-- attaches both Supabase's anon-key Authorization header AND an
-- `x-webhook-secret` header that the function MUST match against its
-- SUBMISSION_WEBHOOK_SECRET env var. Without that secret, anyone with the
-- project's (public) anon key could invoke the function directly and use it
-- as an authenticated proxy to the Node.js worker.
--
-- Two values must be substituted before applying this migration:
--   <YOUR_PROJECT_REF>      - your Supabase project ref (Settings -> API)
--   <YOUR_WEBHOOK_SECRET>   - long random string; set the SAME value as
--                             SUBMISSION_WEBHOOK_SECRET in the function's
--                             secrets (Settings -> Edge Functions -> Secrets)
--
-- ALTERNATIVE (recommended for most users): skip this trigger block entirely
-- and configure the same thing in the dashboard at Database -> Webhooks ->
-- Create a new hook, with:
--     Table        = submission_queue
--     Events       = Insert
--     Type         = Supabase Edge Functions
--     Function     = dispatch-submission-queue
--     HTTP Headers = x-webhook-secret: <YOUR_WEBHOOK_SECRET>
-- The dashboard renders the same trigger under the hood and is much harder
-- to misconfigure.
-- ---------------------------------------------------------------------------
drop trigger if exists submission_queue_dispatch on public.submission_queue;
create trigger submission_queue_dispatch
  after insert on public.submission_queue
  for each row execute function supabase_functions.http_request(
    'https://<YOUR_PROJECT_REF>.supabase.co/functions/v1/dispatch-submission-queue',
    'POST',
    '{"Content-Type":"application/json","x-webhook-secret":"<YOUR_WEBHOOK_SECRET>"}',
    '{}',
    '5000'
  );
