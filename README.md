# Wakeworth

**Make every waking hour count.** 112 hours a week, spent on purpose.

Wakeworth is a weekly time budget for people who want to stop multitasking and
procrastinating. Each task gets a daily allowance, only one timer can run at a
time, unused time goes into a time bank, and a daily Focus Score (0–100) with
streaks shows how the week went.

## Status

| Part | State |
| --- | --- |
| `packages/core` — rules engine | Done: plan, time bank, borrowing, time debt, Focus Score, sleep, streaks, reminders (36 tests) |
| `apps/web` — React PWA | Done: onboarding, Today, Plan (template, this week, next week, vacation days), Insights (week and month), Settings, sleep logging, in-app alerts. Runs in local mode or synced through Supabase |
| `supabase/` — database and sync | Done: schema, row-level security, one-timer-per-user index, live sync |
| Reminders when the app is closed | Done: `reminders` edge function on a 1-minute schedule, web push, service worker |
| Daily summaries | Done: the app saves each finished day's score and bank numbers |
| Google sign-in | Done: "Continue with Google" next to the email link |
| Pinned start times, Apple sign-in | Next |
| `apps/mobile` — Expo app | Later |

## Repo layout

```
wakeworth/
  packages/core/   rules engine + tests (plain TypeScript, no dependencies)
  apps/web/        React PWA (Vite + TypeScript)
  apps/mobile/     Expo app (later)
  supabase/
    migrations/    database schema and the reminders schedule
    functions/     reminders edge function (+ shared rules in _shared/)
  docs/            spec summary and decisions
```

## Getting started

Requires Node 20+.

```bash
npm install
npm run dev       # web app at http://localhost:5173
npm test          # core and web test suites
npm run typecheck
npm run build     # production build in apps/web/dist
```

With no Supabase keys the app runs in **local mode**: no sign-in, data stays in
the browser. Settings → "Load" fills it with a sample week to explore.

### Turn on accounts and sync (Supabase)

1. Create a free project at [supabase.com](https://supabase.com).
2. In its **SQL Editor**, paste and run
   `supabase/migrations/20261201000000_init.sql` (or run `supabase db push` with
   the Supabase CLI linked to the project).
3. Copy `apps/web/.env.example` to `apps/web/.env.local` and fill in the
   project URL and anon key from **Project Settings → API**.
4. In **Authentication → URL Configuration**, set the Site URL to where the app
   runs (`http://localhost:5173` while developing).
5. Restart `npm run dev`. You can sign in with an emailed link, and timers sync
   live across every device signed in to the same account.

### Turn on "Continue with Google" (optional)

1. In [Google Cloud Console](https://console.cloud.google.com/apis/credentials),
   create a project, set up the **OAuth consent screen** (External, app name
   Wakeworth), then **Create credentials → OAuth client ID → Web application**.
2. Under **Authorized redirect URIs**, add
   `https://<your-project-ref>.supabase.co/auth/v1/callback`
   (Supabase shows the exact URL on its Google provider page).
3. In Supabase, **Authentication → Sign In / Providers → Google**: turn it on
   and paste the client ID and client secret.
4. In **Authentication → URL Configuration**, make sure every address the app
   runs on is allowed: `http://localhost:5173` while developing, plus your
   deployed URL.

Someone who signs in with Google and with an email link using the same address
gets one account. Until Google is set up in Supabase, the button shows an error
and email sign-in still works.

### Turn on reminders when the app is closed (optional)

Needs the Supabase setup above and the [Supabase CLI](https://supabase.com/docs/guides/cli).

1. Make a key pair: `npx web-push generate-vapid-keys`.
2. Put the **public** key in `apps/web/.env.local` as `VITE_VAPID_PUBLIC_KEY`.
3. Pick any long random string as a cron secret, then set the function's secrets:
   ```bash
   supabase link --project-ref <your-project-ref>
   supabase secrets set VAPID_PUBLIC_KEY=<public> VAPID_PRIVATE_KEY=<private> \
     VAPID_SUBJECT=mailto:<your-email> CRON_SECRET=<random-string>
   supabase functions deploy reminders
   ```
4. Run `supabase/migrations/20261202000000_reminders.sql` (or `supabase db push`),
   then store two values in Vault from the SQL Editor so the schedule can call
   the function:
   ```sql
   select vault.create_secret('https://<your-project-ref>.supabase.co', 'wakeworth_project_url');
   select vault.create_secret('<the same random-string>', 'wakeworth_cron_secret');
   ```
5. In the app, Settings → Notifications → **Turn on** on each device. On iPhone,
   add Wakeworth to the Home Screen first (iOS 16.4 or later).

Each reminder is sent once per device: 5 minutes left, time's up, "still
going?", day running out, bedtime wind-down (30 minutes before) and the
weekly review (last day of the week from 6 PM).

### Deploy

On Vercel or Netlify, import the repo, set the root directory to `apps/web`,
build command `npm run build`, output `dist`, and add the two `VITE_SUPABASE_*`
variables. Add the deployed URL to Supabase's redirect URLs.

## How the rules work

See [docs/SPEC.md](docs/SPEC.md) for the full summary. In short:

- **Tiers:** Critical, Important, Flexible. Leisure follows Flexible rules.
- **Time bank:** unused Important and Flexible time is banked when a task is
  marked done or the day closes. Unused Critical time is never banked; it counts
  as "Critical missed" unless the task was marked done early, which counts as
  complete.
- **Borrowing:** an overrun is paid from the bank, same tier first, then lower
  tiers. Important savings can't pay for Flexible tasks. What can't be paid
  becomes time debt. The bank and debt reset each week.
- **Focus Score:** `40·Critical + 25·Adherence + 20·Sleep + 15·Focus`. Manual
  entries count half.
- **Streaks:** days at 70+; one freeze per week; vacation days don't count.

## Core API at a glance

```ts
import { resolveDayPlan, computeBank, dayUsage, countSwitches, dailyScore, computeStreak } from '@wakeworth/core';

const plan = resolveDayPlan(template, overrides, '2026-11-16');
const bank = computeBank({ tasks, dates, plans, sessions, completions, dayEnds, now });
const score = dailyScore({
  tasks, plan,
  usage: dayUsage(sessions, '2026-11-16'),
  completedTaskIds: ['study'],
  debtMinutes: bank.byDate['2026-11-16'].debt,
  sleep, sleepTargetMinutes: 480, usualBedtime,
  switches: countSwitches(daySessions, completions),
});
```

All durations are minutes, instants are epoch milliseconds, and days are
`YYYY-MM-DD` strings in the user's local calendar. The app assigns sessions to
local days; the core does no time-zone math.
