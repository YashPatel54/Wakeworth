import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { Tier, Weekday } from '@wakeworth/core';
import { addDays } from '@wakeworth/core';
import { localISODate } from '../lib/derive';
import { DEFAULT_APP_SETTINGS, type AppData, type Mutation, type Repo } from './types';

const URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

export const cloudConfigured = Boolean(URL && KEY);

let client: SupabaseClient | null = null;
export function supabase(): SupabaseClient {
  if (!client)
    client = createClient(URL!, KEY!, {
      // PKCE: the sign-in result comes back as a one-time ?code= that only this
      // browser can redeem (used for both Google and email links).
      auth: { flowType: 'pkce', detectSessionInUrl: true, persistSession: true },
    });
  return client;
}

/** Remove the one-time ?code= (or an error) from the address after a sign-in redirect. */
export function cleanAuthParams() {
  const url = new window.URL(window.location.href);
  let changed = false;
  for (const p of ['code', 'error', 'error_code', 'error_description']) {
    if (url.searchParams.has(p)) {
      url.searchParams.delete(p);
      changed = true;
    }
  }
  if (changed) {
    try {
      window.history.replaceState(null, '', url.pathname + url.search + url.hash);
    } catch {
      /* ignore */
    }
  }
}

/** A sign-in error Supabase put in the address, e.g. if Google sign-in was cancelled. */
export function authErrorFromUrl(): string | null {
  const url = new window.URL(window.location.href);
  const hash = new URLSearchParams(url.hash.slice(1));
  return url.searchParams.get('error_description') ?? hash.get('error_description');
}

/** How far back history is loaded (enough for month insights and streaks). */
const HISTORY_DAYS = 70;

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const ms = (s: string | null) => (s === null ? null : Date.parse(s));

function check<T>(res: { data: T; error: { message: string; code?: string } | null }): T {
  if (res.error) {
    const err = new Error(
      res.error.code === '23505'
        ? 'A timer is already running on another device.'
        : res.error.message,
    );
    throw err;
  }
  return res.data;
}

export function createCloudRepo(userId: string): Repo {
  const db = supabase();
  const since = addDays(localISODate(Date.now()), -HISTORY_DAYS);

  return {
    kind: 'cloud',

    async load(): Promise<AppData> {
      const [profile, tasks, template, overrides, dayMeta, sessions, completions, sleep] =
        await Promise.all([
          db.from('profiles').select('*').eq('id', userId).maybeSingle(),
          db.from('tasks').select('*').order('created_at'),
          db.from('plan_template').select('*'),
          db.from('plan_overrides').select('*').gte('date', since),
          db.from('day_meta').select('*').gte('date', since),
          db.from('sessions').select('*').gte('date', since),
          db.from('completions').select('*').gte('date', since),
          db.from('sleep_logs').select('*').gte('date', since),
        ]);
      const p = check(profile) as Record<string, any> | null;
      return {
        settings: p
          ? {
              weekStart: p.week_start as Weekday,
              sleepTargetMinutes: p.sleep_target_minutes,
              bufferMinutes: p.buffer_minutes,
              bedtime: p.bedtime,
              onboarded: p.onboarded,
            }
          : DEFAULT_APP_SETTINGS,
        tasks: (check(tasks) as any[]).map((t) => ({
          id: t.id,
          name: t.name,
          tier: t.tier as Tier,
          kind: t.kind,
          archived: t.archived,
        })),
        template: (check(template) as any[]).map((r) => ({
          taskId: r.task_id,
          weekday: r.weekday,
          minutes: r.minutes,
          ...(r.pinned_time ? { pinnedTime: r.pinned_time } : {}),
        })),
        overrides: (check(overrides) as any[]).map((r) => ({
          taskId: r.task_id,
          date: r.date,
          minutes: r.minutes,
        })),
        dayMeta: (check(dayMeta) as any[]).map((r) => ({ date: r.date, vacation: r.vacation })),
        sessions: (check(sessions) as any[]).map((r) => ({
          id: r.id,
          taskId: r.task_id,
          date: r.date,
          start: ms(r.started_at)!,
          end: ms(r.ended_at),
          source: r.source,
        })),
        completions: (check(completions) as any[]).map((r) => ({
          taskId: r.task_id,
          date: r.date,
          at: ms(r.at)!,
        })),
        sleep: (check(sleep) as any[]).map((r) => ({
          date: r.date,
          minutesSlept: r.minutes_slept,
          bedtimeMinuteOfDay: r.bedtime_minute,
        })),
      };
    },

    async write(mutations: Mutation[]) {
      // Applied in order: e.g. stop the old timer before starting a new one.
      for (const m of mutations) {
        switch (m.type) {
          case 'sessionsPut':
            check(
              await db.from('sessions').upsert(
                m.sessions.map((s) => ({
                  id: s.id,
                  user_id: userId,
                  task_id: s.taskId,
                  date: s.date,
                  started_at: iso(s.start),
                  ended_at: iso(s.end),
                  source: s.source,
                })),
              ),
            );
            break;
          case 'sessionDelete':
            check(await db.from('sessions').delete().eq('id', m.id));
            break;
          case 'completionSet':
            if (m.at === null)
              check(await db.from('completions').delete().eq('task_id', m.taskId).eq('date', m.date));
            else
              check(
                await db
                  .from('completions')
                  .upsert({ user_id: userId, task_id: m.taskId, date: m.date, at: iso(m.at) }),
              );
            break;
          case 'templateSet':
            check(
              await db
                .from('plan_template')
                .upsert({ user_id: userId, task_id: m.taskId, weekday: m.weekday, minutes: m.minutes }),
            );
            break;
          case 'overrideSet':
            if (m.minutes === null)
              check(await db.from('plan_overrides').delete().eq('task_id', m.taskId).eq('date', m.date));
            else
              check(
                await db
                  .from('plan_overrides')
                  .upsert({ user_id: userId, task_id: m.taskId, date: m.date, minutes: m.minutes }),
              );
            break;
          case 'dayMetaSet':
            check(await db.from('day_meta').upsert({ user_id: userId, date: m.date, vacation: m.vacation }));
            break;
          case 'taskPut':
            check(
              await db.from('tasks').upsert({
                id: m.task.id,
                user_id: userId,
                name: m.task.name,
                tier: m.task.tier,
                kind: m.task.kind ?? 'task',
                archived: m.task.archived ?? false,
              }),
            );
            break;
          case 'sleepPut':
            check(
              await db.from('sleep_logs').upsert({
                user_id: userId,
                date: m.log.date,
                minutes_slept: m.log.minutesSlept,
                bedtime_minute: m.log.bedtimeMinuteOfDay,
              }),
            );
            break;
          case 'settingsPut':
            check(
              await db
                .from('profiles')
                .update({
                  week_start: m.settings.weekStart,
                  sleep_target_minutes: m.settings.sleepTargetMinutes,
                  buffer_minutes: m.settings.bufferMinutes,
                  bedtime: m.settings.bedtime,
                  onboarded: m.settings.onboarded,
                  time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
                })
                .eq('id', userId),
            );
            break;
          case 'replaceAll':
            throw new Error('Replacing all data is only available in local mode.');
        }
      }
    },

    async saveSummaries(rows) {
      if (!rows.length) return;
      check(
        await db.from('day_summaries').upsert(
          rows.map((r) => ({
            user_id: userId,
            date: r.date,
            score: r.score,
            critical: r.critical,
            adherence: r.adherence,
            sleep: r.sleep,
            focus: r.focus,
            saved: r.saved,
            borrowed: r.borrowed,
            debt: r.debt,
            critical_missed: r.criticalMissed,
          })),
        ),
      );
    },

    subscribe(onChange) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const channel = db
        .channel(`wakeworth-${userId}`)
        .on('postgres_changes', { event: '*', schema: 'public' }, () => {
          clearTimeout(timer);
          timer = setTimeout(onChange, 300);
        })
        .subscribe();
      return () => {
        clearTimeout(timer);
        void db.removeChannel(channel);
      };
    },
  };
}
