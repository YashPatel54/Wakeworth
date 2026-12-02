-- Reminders: a log so each reminder is sent once, and a schedule that calls the
-- reminders edge function every minute.

create table public.notification_log (
  user_id uuid not null references auth.users on delete cascade,
  key     text not null,
  sent_at timestamptz not null default now(),
  primary key (user_id, key)
);
-- Only the edge function (service role) touches this table.
alter table public.notification_log enable row level security;

create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;

-- Reads two Vault secrets at run time, so nothing secret lives in this file:
--   wakeworth_project_url  e.g. https://abcd1234.supabase.co
--   wakeworth_cron_secret  the same value as the function's CRON_SECRET
select cron.schedule(
  'wakeworth-reminders',
  '* * * * *',
  $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'wakeworth_project_url')
           || '/functions/v1/reminders',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'wakeworth_cron_secret')
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 20000
  )
  where exists (select 1 from vault.decrypted_secrets where name = 'wakeworth_project_url');
  $$
);
