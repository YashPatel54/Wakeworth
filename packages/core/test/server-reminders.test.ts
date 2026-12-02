import { describe, expect, it } from 'vitest';
import { isDayRunningOut, resolveDayPlan, type Weekday } from '../src/index.js';
import {
  localClock,
  minutesUntilBedtime,
  planForDay,
  remindersFor,
  type ProfileRow,
  type SessionRow,
  type TaskRow,
} from '../../../supabase/functions/_shared/reminders.ts';

// Tue 1 Dec 2026, 18:00 in Los Angeles = 02:00 UTC on 2 Dec.
const LA_6PM = Date.UTC(2026, 11, 2, 2, 0);
const profile: ProfileRow = { id: 'u', time_zone: 'America/Los_Angeles', bedtime: '23:00', week_start: 1 };
const tasks: TaskRow[] = [
  { id: 'study', name: 'Studying', tier: 'critical', kind: 'task', archived: false },
  { id: 'cook', name: 'Cooking', tier: 'flexible', kind: 'task', archived: false },
  { id: 'old', name: 'Old task', tier: 'critical', kind: 'task', archived: true },
];
const template = [
  { task_id: 'study', weekday: 2, minutes: 180 },
  { task_id: 'cook', weekday: 2, minutes: 60 },
  { task_id: 'old', weekday: 2, minutes: 60 },
];
const minsAgo = (m: number) => new Date(LA_6PM - m * 60_000).toISOString();
const session = (taskId: string, startedMinsAgo: number, endedMinsAgo: number | null): SessionRow => ({
  id: `${taskId}-${startedMinsAgo}`,
  task_id: taskId,
  date: '2026-12-01',
  started_at: minsAgo(startedMinsAgo),
  ended_at: endedMinsAgo === null ? null : minsAgo(endedMinsAgo),
});
const run = (sessions: SessionRow[], extra: Partial<Parameters<typeof remindersFor>[0]> = {}) =>
  remindersFor({ nowMs: LA_6PM, profile, tasks, template, overrides: [], sessions, completions: [], ...extra }).map((r) => r.key);

describe('server reminder rules', () => {
  it('reads the local clock in the user time zone', () => {
    expect(localClock(LA_6PM, 'America/Los_Angeles')).toEqual({ date: '2026-12-01', weekday: 2, minuteOfDay: 1080 });
    expect(localClock(LA_6PM, 'Not/AZone').date).toBe('2026-12-02'); // falls back to UTC
  });

  it('resolves the day plan the same way as the core, minus archived tasks', () => {
    const overrides = [{ task_id: 'cook', date: '2026-12-01', minutes: 30 }];
    const clock = localClock(LA_6PM, profile.time_zone);
    const core = resolveDayPlan(
      template.map((t) => ({ taskId: t.task_id, weekday: t.weekday as Weekday, minutes: t.minutes })),
      overrides.map((o) => ({ taskId: o.task_id, date: o.date, minutes: o.minutes })),
      clock.date,
    );
    delete core.old;
    expect(planForDay(tasks, template, overrides, clock)).toEqual(core);
  });

  it('warns 5 minutes before, then says time is up', () => {
    expect(run([session('cook', 56, null)])).toContain('5min:cook-56');
    expect(run([session('cook', 61, null)])).toContain('up:cook-61');
    expect(run([session('cook', 30, 0), session('cook', 31, null)])).toContain('up:cook-31');
  });

  it('checks in 15 minutes past the allowance or after a 2-hour session', () => {
    expect(run([session('cook', 76, null)])).toContain('checkin:cook-76:1');
    expect(run([session('study', 121, null)])).toContain('checkin:study-121:2');
  });

  it('warns when the day is running out, matching the core threshold', () => {
    // 5 h to bedtime, 3 h of Studying left → not yet (3 × 1.25 = 3.75 h).
    expect(run([])).not.toContain('dayout:2026-12-01');
    const late = LA_6PM + 100 * 60_000; // 19:40 → 3 h 20 m to bedtime
    expect(isDayRunningOut(180, 200)).toBe(true);
    expect(remindersFor({ nowMs: late, profile, tasks, template, overrides: [], sessions: [], completions: [] }).map((r) => r.key)).toContain('dayout:2026-12-01');
    expect(
      remindersFor({ nowMs: late, profile, tasks, template, overrides: [], sessions: [], completions: [{ task_id: 'study', date: '2026-12-01' }] }).map((r) => r.key),
    ).not.toContain('dayout:2026-12-01');
  });

  it('winds down 30 minutes before bedtime, including after-midnight bedtimes', () => {
    const at2235 = LA_6PM + 275 * 60_000;
    expect(remindersFor({ nowMs: at2235, profile, tasks, template, overrides: [], sessions: [], completions: [] }).map((r) => r.key)).toContain('bed:2026-12-01');
    expect(minutesUntilBedtime({ date: '2026-12-01', weekday: 2, minuteOfDay: 23 * 60 }, '00:30')).toBe(90);
  });

  it('asks for the weekly review on the last day of the week from 6 PM', () => {
    const sun = { ...profile, week_start: 3 }; // week Wed–Tue → Tuesday is the last day
    expect(remindersFor({ nowMs: LA_6PM, profile: sun, tasks, template, overrides: [], sessions: [], completions: [] }).map((r) => r.key)).toContain('week:2026-12-01');
    expect(run([])).not.toContain('week:2026-12-01');
  });
});
