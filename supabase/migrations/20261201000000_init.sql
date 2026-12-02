-- Wakeworth initial schema.
-- Every table is private to its owner through row-level security.

-- ---------------------------------------------------------------- profiles
create table public.profiles (
  id                   uuid primary key references auth.users on delete cascade,
  sleep_target_minutes int  not null default 480 check (sleep_target_minutes between 240 and 720),
  buffer_minutes       int  not null default 90  check (buffer_minutes between 0 and 480),
  week_start           smallint not null default 1 check (week_start between 0 and 6),
  bedtime              text not null default '23:00' check (bedtime ~ '^[0-2][0-9]:[0-5][0-9]$'),
  time_zone            text not null default 'UTC',
  onboarded            boolean not null default false,
  created_at           timestamptz not null default now()
);

-- Create a profile row for every new account.
create function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into public.profiles (id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------- tasks
create table public.tasks (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  name       text not null check (char_length(name) between 1 and 60),
  tier       text not null check (tier in ('critical', 'important', 'flexible')),
  kind       text not null default 'task' check (kind in ('task', 'leisure')),
  archived   boolean not null default false,
  created_at timestamptz not null default now()
);
create index tasks_user_idx on public.tasks (user_id);

-- ---------------------------------------------------------------- weekly plan
create table public.plan_template (
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  task_id     uuid not null references public.tasks on delete cascade,
  weekday     smallint not null check (weekday between 0 and 6),
  minutes     int not null check (minutes between 0 and 1440),
  pinned_time text check (pinned_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  primary key (task_id, weekday)
);
create index plan_template_user_idx on public.plan_template (user_id);

create table public.plan_overrides (
  user_id     uuid not null default auth.uid() references auth.users on delete cascade,
  task_id     uuid not null references public.tasks on delete cascade,
  date        date not null,
  minutes     int not null check (minutes between 0 and 1440),
  pinned_time text check (pinned_time ~ '^[0-2][0-9]:[0-5][0-9]$'),
  primary key (task_id, date)
);
create index plan_overrides_user_date_idx on public.plan_overrides (user_id, date);

create table public.day_meta (
  user_id  uuid not null default auth.uid() references auth.users on delete cascade,
  date     date not null,
  vacation boolean not null default false,
  primary key (user_id, date)
);

-- ---------------------------------------------------------------- tracking
create table public.sessions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  task_id    uuid not null references public.tasks on delete cascade,
  date       date not null,
  started_at timestamptz not null,
  ended_at   timestamptz,
  source     text not null default 'timer' check (source in ('timer', 'manual')),
  created_at timestamptz not null default now(),
  check (ended_at is null or ended_at >= started_at)
);
create index sessions_user_date_idx on public.sessions (user_id, date);

-- One timer at a time, across every device: at most one open session per user.
create unique index sessions_one_open_timer
  on public.sessions (user_id) where ended_at is null;

create table public.completions (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  task_id uuid not null references public.tasks on delete cascade,
  date    date not null,
  at      timestamptz not null default now(),
  primary key (task_id, date)
);
create index completions_user_date_idx on public.completions (user_id, date);

create table public.sleep_logs (
  user_id         uuid not null default auth.uid() references auth.users on delete cascade,
  date            date not null,
  minutes_slept   int not null check (minutes_slept between 0 and 1440),
  bedtime_minute  int not null check (bedtime_minute between 0 and 1439),
  primary key (user_id, date)
);

-- Final daily numbers, written by the end-of-day job; history for insights.
create table public.day_summaries (
  user_id         uuid not null default auth.uid() references auth.users on delete cascade,
  date            date not null,
  score           smallint not null check (score between 0 and 100),
  critical        real not null,
  adherence       real not null,
  sleep           real not null,
  focus           real not null,
  saved           real not null default 0,
  borrowed        real not null default 0,
  debt            real not null default 0,
  critical_missed real not null default 0,
  primary key (user_id, date)
);

create table public.push_subscriptions (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null default auth.uid() references auth.users on delete cascade,
  endpoint   text not null unique,
  p256dh     text not null,
  auth       text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- security
alter table public.profiles           enable row level security;
alter table public.tasks              enable row level security;
alter table public.plan_template      enable row level security;
alter table public.plan_overrides     enable row level security;
alter table public.day_meta           enable row level security;
alter table public.sessions           enable row level security;
alter table public.completions        enable row level security;
alter table public.sleep_logs         enable row level security;
alter table public.day_summaries      enable row level security;
alter table public.push_subscriptions enable row level security;

create policy "own profile" on public.profiles
  for all using (id = auth.uid()) with check (id = auth.uid());

do $$
declare t text;
begin
  foreach t in array array['tasks','plan_template','plan_overrides','day_meta','sessions',
                           'completions','sleep_logs','day_summaries','push_subscriptions']
  loop
    execute format(
      'create policy "own rows" on public.%I for all using (user_id = auth.uid()) with check (user_id = auth.uid())',
      t);
  end loop;
end $$;

-- A plan row may only point at the owner's own task.
create function public.task_is_mine(t uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tasks where id = t and user_id = auth.uid())
$$;

create policy "own task only" on public.plan_template  as restrictive for all with check (public.task_is_mine(task_id));
create policy "own task only" on public.plan_overrides as restrictive for all with check (public.task_is_mine(task_id));
create policy "own task only" on public.sessions       as restrictive for all with check (public.task_is_mine(task_id));
create policy "own task only" on public.completions    as restrictive for all with check (public.task_is_mine(task_id));

-- ---------------------------------------------------------------- live sync
alter publication supabase_realtime add table
  public.sessions, public.completions, public.tasks, public.plan_template,
  public.plan_overrides, public.day_meta, public.sleep_logs, public.profiles;
