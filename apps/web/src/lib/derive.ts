/**
 * Turns stored app data into what the screens show, using @wakeworth/core.
 * Everything here is pure and works in the user's local time.
 */
import {
  addDays,
  computeBank,
  computeStreak,
  countSwitches,
  dailyScore,
  dayUsage,
  effectiveTier,
  resolveDayPlan,
  usualBedtime,
  weekDates,
  type BankResult,
  type DayPlan,
  type ISODate,
  type ScoreBreakdown,
  type Session,
  type StreakDay,
} from '@wakeworth/core';
import type { AppData, AppTask, DaySummary, StoredSession } from '../data/types';

const pad = (n: number) => String(n).padStart(2, '0');

export function localISODate(ms: number): ISODate {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** The instant of a local wall-clock time ("HH:MM") on a local date. */
export function atLocalTime(date: ISODate, hhmm = '00:00'): number {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  const [h, min] = hhmm.split(':').map(Number) as [number, number];
  return new Date(y, m - 1, d, h, min).getTime();
}

/** When a day closes: bedtime that evening, or early the next morning for after-midnight bedtimes. */
export function bedtimeInstant(date: ISODate, bedtime: string): number {
  const hour = Number(bedtime.split(':')[0]);
  return hour < 12 ? atLocalTime(addDays(date, 1), bedtime) : atLocalTime(date, bedtime);
}

export function minuteOfDay(ms: number): number {
  const d = new Date(ms);
  return d.getHours() * 60 + d.getMinutes();
}

/** Split [start, end] at local midnights so each piece belongs to one day. */
export function splitByDay(start: number, end: number): { date: ISODate; start: number; end: number }[] {
  const parts: { date: ISODate; start: number; end: number }[] = [];
  let from = start;
  while (from < end) {
    const date = localISODate(from);
    const boundary = atLocalTime(addDays(date, 1));
    const to = Math.min(end, boundary);
    parts.push({ date, start: from, end: to });
    from = to;
  }
  return parts.length ? parts : [{ date: localISODate(start), start, end }];
}

export const activeTasks = (data: AppData) => data.tasks.filter((t) => !t.archived);
export const taskById = (data: AppData, id: string) => data.tasks.find((t) => t.id === id);
export const runningSession = (data: AppData): StoredSession | undefined =>
  data.sessions.find((s) => s.end === null);

/** Minutes planned per task on a date. Archived tasks drop out from today on. */
export function planFor(data: AppData, date: ISODate, today: ISODate): DayPlan {
  const plan = resolveDayPlan(data.template, data.overrides, date);
  const keep = new Set(data.tasks.filter((t) => !t.archived || date < today).map((t) => t.id));
  for (const id of Object.keys(plan)) if (!keep.has(id)) delete plan[id];
  return plan;
}

/** Sessions as the core expects them: the running one ends "now". */
export function coreSessions(data: AppData, now: number): Session[] {
  return data.sessions.map((s) => ({ ...s, end: s.end ?? Math.max(now, s.start) }));
}

export interface WeekView {
  dates: ISODate[];
  plans: Record<ISODate, DayPlan>;
  bank: BankResult;
}

export function weekView(data: AppData, anyDate: ISODate, now: number): WeekView {
  const today = localISODate(now);
  const dates = weekDates(anyDate, data.settings.weekStart);
  const plans = Object.fromEntries(dates.map((d) => [d, planFor(data, d, today)]));
  const dayEnds = Object.fromEntries(dates.map((d) => [d, bedtimeInstant(d, data.settings.bedtime)]));
  const bank = computeBank({
    tasks: data.tasks,
    dates: dates.filter((d) => d <= today),
    plans,
    sessions: coreSessions(data, now),
    completions: data.completions,
    dayEnds,
    now,
  });
  return { dates, plans, bank };
}

export function scoreFor(data: AppData, date: ISODate, week: WeekView, now: number): ScoreBreakdown {
  const sessions = coreSessions(data, now).filter((s) => s.date === date);
  const recentBedtimes = data.sleep
    .filter((l) => l.date < date)
    .sort((a, b) => b.date.localeCompare(a.date))
    .slice(0, 14)
    .map((l) => l.bedtimeMinuteOfDay);
  return dailyScore({
    tasks: data.tasks,
    plan: week.plans[date] ?? planFor(data, date, localISODate(now)),
    usage: dayUsage(sessions, date),
    completedTaskIds: data.completions.filter((c) => c.date === date).map((c) => c.taskId),
    debtMinutes: week.bank.byDate[date]?.debt ?? 0,
    sleep: data.sleep.find((l) => l.date === date) ?? null,
    sleepTargetMinutes: data.settings.sleepTargetMinutes,
    usualBedtime: usualBedtime(recentBedtimes),
    switches: countSwitches(sessions, data.completions),
  });
}

/** First day with any tracked activity; days before it have no score. */
export function firstActiveDate(data: AppData): ISODate | null {
  const dates = [
    ...data.sessions.map((s) => s.date),
    ...data.sleep.map((l) => l.date),
    ...data.completions.map((c) => c.date),
  ];
  return dates.length ? dates.reduce((a, b) => (a < b ? a : b)) : null;
}

export interface DayRecord {
  date: ISODate;
  score: ScoreBreakdown | null;
  vacation: boolean;
  /** Today's score is still moving. */
  live: boolean;
}

/** Scores for the last `days` days up to today (oldest first). */
export function history(data: AppData, now: number, days = 56): DayRecord[] {
  const today = localISODate(now);
  const first = firstActiveDate(data);
  const weeks = new Map<string, WeekView>();
  const out: DayRecord[] = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = addDays(today, -i);
    const vacation = data.dayMeta.some((m) => m.date === date && m.vacation);
    if (!first || date < first) {
      out.push({ date, score: null, vacation, live: false });
      continue;
    }
    const key = weekDates(date, data.settings.weekStart)[0]!;
    let week = weeks.get(key);
    if (!week) weeks.set(key, (week = weekView(data, date, now)));
    out.push({ date, score: scoreFor(data, date, week, now), vacation, live: date === today });
  }
  return out;
}

export function streakFrom(records: DayRecord[], data: AppData) {
  const days: StreakDay[] = records
    .filter((r) => !r.live)
    .map((r) => ({ date: r.date, score: r.score?.score ?? null, vacation: r.vacation }));
  return computeStreak(days, data.settings.weekStart);
}

/** Final numbers for recent days whose bedtime has passed. */
export function finishedDaySummaries(data: AppData, now: number, days = 8): DaySummary[] {
  const out: DaySummary[] = [];
  const weeks = new Map<string, WeekView>();
  for (const r of history(data, now, days + 1)) {
    if (!r.score || bedtimeInstant(r.date, data.settings.bedtime) > now) continue;
    const key = weekDates(r.date, data.settings.weekStart)[0]!;
    let week = weeks.get(key);
    if (!week) weeks.set(key, (week = weekView(data, r.date, now)));
    const b = week.bank.byDate[r.date];
    out.push({
      date: r.date,
      score: r.score.score,
      critical: r.score.critical,
      adherence: r.score.adherence,
      sleep: r.score.sleep,
      focus: r.score.focus,
      saved: b?.saved ?? 0,
      borrowed: b?.borrowed ?? 0,
      debt: b?.debt ?? 0,
      criticalMissed: b?.criticalMissed ?? 0,
    });
  }
  return out;
}

/** Planned minutes of Critical tasks not yet done today. */
export function unfinishedCritical(data: AppData, date: ISODate, plan: DayPlan, now: number): number {
  const usage = dayUsage(coreSessions(data, now), date);
  let left = 0;
  for (const t of data.tasks) {
    const p = plan[t.id] ?? 0;
    if (!p || effectiveTier(t) !== 'critical') continue;
    if (data.completions.some((c) => c.taskId === t.id && c.date === date)) continue;
    const u = usage[t.id];
    left += Math.max(0, p - (u ? u.timer + u.manual : 0));
  }
  return left;
}

export const TIER_ORDER = { critical: 0, important: 1, flexible: 2 } as const;
export function sortTasks<T extends AppTask>(tasks: T[]): T[] {
  return [...tasks].sort(
    (a, b) => TIER_ORDER[effectiveTier(a)] - TIER_ORDER[effectiveTier(b)] || a.name.localeCompare(b.name),
  );
}
