/**
 * Which reminders a user is due right now. Pure and dependency-free, so the
 * reminders edge function (Deno) and the test suite (Node) share it.
 *
 * Mirrors the thresholds in @wakeworth/core (reminders.ts) and the spec:
 *   5 min left · time's up · "still going?" check-in · day running out ·
 *   bedtime wind-down (30 min) · weekly review (last day of the week, 6 PM).
 * Each reminder has a key; the caller sends a key at most once.
 */

export interface ProfileRow {
  id: string;
  time_zone: string;
  bedtime: string; // "HH:MM"
  week_start: number; // 0 = Sunday
}
export interface TaskRow {
  id: string;
  name: string;
  tier: 'critical' | 'important' | 'flexible';
  kind: 'task' | 'leisure';
  archived: boolean;
}
export interface TemplateRow {
  task_id: string;
  weekday: number;
  minutes: number;
}
export interface OverrideRow {
  task_id: string;
  date: string;
  minutes: number;
}
export interface SessionRow {
  id: string;
  task_id: string;
  date: string;
  started_at: string;
  ended_at: string | null;
}
export interface CompletionRow {
  task_id: string;
  date: string;
}

export interface Reminder {
  key: string;
  title: string;
  body: string;
}

export interface LocalClock {
  date: string; // YYYY-MM-DD in the user's time zone
  weekday: number; // 0 = Sunday
  minuteOfDay: number;
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** The user's local date and time for an instant, in their IANA time zone. */
export function localClock(nowMs: number, timeZone: string): LocalClock {
  let tz = timeZone;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
  } catch {
    tz = 'UTC';
  }
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      weekday: 'short',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(nowMs))
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: WEEKDAYS.indexOf(parts.weekday!),
    minuteOfDay: Number(parts.hour) * 60 + Number(parts.minute),
  };
}

/** Minutes from now until bedtime; bedtimes before noon belong to the night after. */
export function minutesUntilBedtime(clock: LocalClock, bedtime: string): number {
  const [h, m] = bedtime.split(':').map(Number) as [number, number];
  const bed = h * 60 + m + (h < 12 ? 1440 : 0);
  return bed - clock.minuteOfDay;
}

/** Template for the weekday, with date overrides on top; archived tasks left out. */
export function planForDay(
  tasks: TaskRow[],
  template: TemplateRow[],
  overrides: OverrideRow[],
  clock: LocalClock,
): Record<string, number> {
  const active = new Set(tasks.filter((t) => !t.archived).map((t) => t.id));
  const plan: Record<string, number> = {};
  for (const e of template) if (e.weekday === clock.weekday) plan[e.task_id] = (plan[e.task_id] ?? 0) + e.minutes;
  for (const o of overrides) if (o.date === clock.date) plan[o.task_id] = o.minutes;
  for (const id of Object.keys(plan)) if (!(plan[id]! > 0) || !active.has(id)) delete plan[id];
  return plan;
}

const fmt = (minutes: number) => {
  const m = Math.round(Math.abs(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  return h ? (r ? `${h}h ${r}m` : `${h}h`) : `${r}m`;
};

export const WARNING_MINUTES = 5;
export const CHECKIN_OVER_MINUTES = 15;
export const CHECKIN_SESSION_MINUTES = 120;
export const WIND_DOWN_MINUTES = 30;
export const WEEK_REVIEW_MINUTE = 18 * 60;

export function remindersFor(args: {
  nowMs: number;
  profile: ProfileRow;
  tasks: TaskRow[];
  template: TemplateRow[];
  overrides: OverrideRow[];
  sessions: SessionRow[];
  completions: CompletionRow[];
}): Reminder[] {
  const { nowMs, profile, tasks } = args;
  const clock = localClock(nowMs, profile.time_zone);
  const plan = planForDay(tasks, args.template, args.overrides, clock);
  const today = args.sessions.filter((s) => s.date === clock.date);
  const usedMinutes = (taskId: string) =>
    today
      .filter((s) => s.task_id === taskId)
      .reduce((sum, s) => sum + Math.max(0, (s.ended_at ? Date.parse(s.ended_at) : nowMs) - Date.parse(s.started_at)) / 60_000, 0);
  const done = (taskId: string) => args.completions.some((c) => c.task_id === taskId && c.date === clock.date);
  const out: Reminder[] = [];

  // The running timer: at most one timer reminder per run, most urgent first.
  const open = args.sessions.find((s) => s.ended_at === null);
  const task = open && tasks.find((t) => t.id === open.task_id);
  if (open && task) {
    const planned = plan[task.id] ?? 0;
    const used = usedMinutes(task.id);
    const sessionMinutes = (nowMs - Date.parse(open.started_at)) / 60_000;
    if (sessionMinutes >= CHECKIN_SESSION_MINUTES || used >= planned + CHECKIN_OVER_MINUTES) {
      out.push({
        key: `checkin:${open.id}:${Math.floor(sessionMinutes / 60)}`,
        title: `Still on ${task.name}?`,
        body: `This session has run ${fmt(sessionMinutes)}. Open Wakeworth to keep going or stop the timer.`,
      });
    } else if (used >= planned) {
      out.push({
        key: `up:${open.id}`,
        title: planned ? `Time's up for ${task.name}` : `${task.name} isn't planned today`,
        body: 'Wrap up, or keep going on saved time.',
      });
    } else if (planned > WARNING_MINUTES && used >= planned - WARNING_MINUTES) {
      out.push({ key: `5min:${open.id}`, title: `${WARNING_MINUTES} minutes left on ${task.name}`, body: 'Start wrapping up.' });
    }
  }

  const toBed = minutesUntilBedtime(clock, profile.bedtime);
  if (toBed > 0) {
    let critLeft = 0;
    for (const t of tasks) {
      const p = plan[t.id] ?? 0;
      if (!p || t.kind === 'leisure' || t.tier !== 'critical' || done(t.id)) continue;
      critLeft += Math.max(0, p - usedMinutes(t.id));
    }
    if (critLeft > 0 && toBed < 1.25 * critLeft) {
      out.push({
        key: `dayout:${clock.date}`,
        title: 'Your day is running out',
        body: `${fmt(critLeft)} of Critical work left and ${fmt(toBed)} until bedtime.`,
      });
    }
    if (toBed <= WIND_DOWN_MINUTES) {
      out.push({ key: `bed:${clock.date}`, title: 'Time to wind down', body: `Bedtime in ${fmt(toBed)}.` });
    }
  }

  const lastDay = (profile.week_start + 6) % 7;
  if (clock.weekday === lastDay && clock.minuteOfDay >= WEEK_REVIEW_MINUTE) {
    out.push({ key: `week:${clock.date}`, title: 'Plan next week', body: 'Same plan as this week, or any changes?' });
  }
  return out;
}
