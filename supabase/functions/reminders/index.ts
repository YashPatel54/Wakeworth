// Wakeworth reminders: runs every minute (pg_cron → this function) and sends
// web push notifications for reminders each user is due. Each reminder key is
// sent at most once, recorded in public.notification_log.
//
// Secrets (supabase secrets set …): CRON_SECRET, VAPID_PUBLIC_KEY,
// VAPID_PRIVATE_KEY, VAPID_SUBJECT (e.g. mailto:you@example.com).
// SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are provided by Supabase.

import { createClient } from 'npm:@supabase/supabase-js@2.45.4';
import webpush from 'npm:web-push@3.6.7';
import {
  localClock,
  remindersFor,
  type CompletionRow,
  type OverrideRow,
  type ProfileRow,
  type SessionRow,
  type TaskRow,
  type TemplateRow,
} from '../_shared/reminders.ts';

interface SubscriptionRow {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

const env = (name: string) => {
  const v = Deno.env.get(name);
  if (!v) throw new Error(`Missing secret ${name}`);
  return v;
};

const groupBy = <T extends { user_id: string }>(rows: T[] | null) => {
  const map = new Map<string, T[]>();
  for (const r of rows ?? []) map.set(r.user_id, [...(map.get(r.user_id) ?? []), r]);
  return map;
};

Deno.serve(async (req) => {
  if (req.headers.get('x-cron-secret') !== env('CRON_SECRET')) {
    return new Response('Forbidden', { status: 403 });
  }

  const db = createClient(env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false },
  });
  webpush.setVapidDetails(env('VAPID_SUBJECT'), env('VAPID_PUBLIC_KEY'), env('VAPID_PRIVATE_KEY'));

  const now = Date.now();
  const { data: subs, error } = await db.from('push_subscriptions').select('*');
  if (error) return new Response(error.message, { status: 500 });
  const subsByUser = groupBy(subs as SubscriptionRow[]);
  const userIds = [...subsByUser.keys()];
  if (!userIds.length) return Response.json({ users: 0, sent: 0 });

  // Every user's "today" falls within one UTC day either side of now.
  const day = (offset: number) => new Date(now + offset * 86_400_000).toISOString().slice(0, 10);
  const [profiles, tasks, template, overrides, sessions, completions] = await Promise.all([
    db.from('profiles').select('id, time_zone, bedtime, week_start').in('id', userIds),
    db.from('tasks').select('id, user_id, name, tier, kind, archived').in('user_id', userIds),
    db.from('plan_template').select('user_id, task_id, weekday, minutes').in('user_id', userIds),
    db.from('plan_overrides').select('user_id, task_id, date, minutes').in('user_id', userIds).gte('date', day(-1)).lte('date', day(1)),
    db.from('sessions').select('id, user_id, task_id, date, started_at, ended_at').in('user_id', userIds).gte('date', day(-2)).lte('date', day(1)),
    db.from('completions').select('user_id, task_id, date').in('user_id', userIds).gte('date', day(-1)).lte('date', day(1)),
  ]);
  const by = {
    tasks: groupBy(tasks.data as (TaskRow & { user_id: string })[]),
    template: groupBy(template.data as (TemplateRow & { user_id: string })[]),
    overrides: groupBy(overrides.data as (OverrideRow & { user_id: string })[]),
    sessions: groupBy(sessions.data as (SessionRow & { user_id: string })[]),
    completions: groupBy(completions.data as (CompletionRow & { user_id: string })[]),
  };

  let sent = 0;
  for (const profile of (profiles.data ?? []) as ProfileRow[]) {
    const reminders = remindersFor({
      nowMs: now,
      profile,
      tasks: by.tasks.get(profile.id) ?? [],
      template: by.template.get(profile.id) ?? [],
      overrides: by.overrides.get(profile.id) ?? [],
      // An open timer may have started yesterday; keep it, plus today's sessions.
      sessions: (by.sessions.get(profile.id) ?? []).filter(
        (s) => s.ended_at === null || s.date === localClock(now, profile.time_zone).date,
      ),
      completions: by.completions.get(profile.id) ?? [],
    });

    for (const r of reminders) {
      // Claim the key first; if it already exists this reminder was sent before.
      const claim = await db
        .from('notification_log')
        .upsert({ user_id: profile.id, key: r.key }, { onConflict: 'user_id,key', ignoreDuplicates: true })
        .select('key');
      if (claim.error || !claim.data?.length) continue;

      const payload = JSON.stringify({ title: r.title, body: r.body, tag: r.key.split(':')[0], url: '/#today' });
      for (const sub of subsByUser.get(profile.id) ?? []) {
        try {
          await webpush.sendNotification(
            { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
            payload,
            { TTL: 600, urgency: 'high' },
          );
          sent++;
        } catch (e) {
          const status = (e as { statusCode?: number }).statusCode;
          // The browser dropped this subscription; forget it.
          if (status === 404 || status === 410) await db.from('push_subscriptions').delete().eq('id', sub.id);
        }
      }
    }
  }

  // Keep the log small.
  if (new Date(now).getUTCMinutes() === 0) {
    await db.from('notification_log').delete().lt('sent_at', new Date(now - 14 * 86_400_000).toISOString());
  }

  return Response.json({ users: userIds.length, sent });
});
