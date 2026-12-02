import { addDays, weekDates, type TemplateEntry, type Tier, type Weekday } from '@wakeworth/core';
import { localISODate, minuteOfDay, atLocalTime } from '../lib/derive';
import { newId } from '../lib/format';
import type { AppData, AppTask, Settings, StoredSession } from './types';

type Hours = [number, number, number, number, number, number, number]; // Sun … Sat

interface PresetTask {
  name: string;
  tier: Tier | 'leisure';
  hours: Hours;
}

export interface Preset {
  id: string;
  name: string;
  blurb: string;
  tasks: PresetTask[];
}

export const PRESETS: Preset[] = [
  {
    id: 'student',
    name: 'Student',
    blurb: 'Classes, study blocks, gym three times a week',
    tasks: [
      { name: 'Classes', tier: 'critical', hours: [0, 3, 3, 3, 3, 3, 0] },
      { name: 'Studying', tier: 'critical', hours: [2, 3, 3, 3, 3, 2, 2] },
      { name: 'Gym', tier: 'important', hours: [0, 1.5, 0, 1.5, 0, 1.5, 1] },
      { name: 'Time with loved ones', tier: 'important', hours: [1.5, 1, 1, 1, 1, 1, 1.5] },
      { name: 'Cooking & eating', tier: 'flexible', hours: [2.5, 2.5, 2.5, 2.5, 2.5, 2.5, 2.5] },
      { name: 'Chores & errands', tier: 'flexible', hours: [0, 0, 0, 0, 0, 0, 1.5] },
      { name: 'Leisure', tier: 'leisure', hours: [3, 1.5, 1.5, 1.5, 1.5, 2, 3] },
    ],
  },
  {
    id: 'nine-to-five',
    name: '9–5 worker',
    blurb: 'Weekday work, evening exercise, free weekends',
    tasks: [
      { name: 'Work', tier: 'critical', hours: [0, 8, 8, 8, 8, 8, 0] },
      { name: 'Learning', tier: 'important', hours: [1, 0, 1, 0, 1, 0, 1] },
      { name: 'Exercise', tier: 'important', hours: [1, 1, 0, 1, 0, 1, 1] },
      { name: 'Time with loved ones', tier: 'important', hours: [3, 1.5, 1.5, 1.5, 1.5, 1.5, 3] },
      { name: 'Cooking & eating', tier: 'flexible', hours: [2, 2, 2, 2, 2, 2, 2] },
      { name: 'Chores & errands', tier: 'flexible', hours: [0, 0, 0, 0, 0, 0, 2] },
      { name: 'Leisure', tier: 'leisure', hours: [4, 2, 2, 2, 2, 2.5, 4] },
    ],
  },
  {
    id: 'fitness',
    name: 'Fitness-focused',
    blurb: 'Daily training around a full-time job',
    tasks: [
      { name: 'Work', tier: 'critical', hours: [0, 8, 8, 8, 8, 8, 0] },
      { name: 'Training', tier: 'critical', hours: [0, 1.5, 1.5, 1.5, 1.5, 1.5, 2] },
      { name: 'Stretching & recovery', tier: 'important', hours: [1, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5] },
      { name: 'Meal prep', tier: 'important', hours: [2, 0, 0, 0, 0, 0, 0] },
      { name: 'Cooking & eating', tier: 'flexible', hours: [2, 2, 2, 2, 2, 2, 2] },
      { name: 'Leisure', tier: 'leisure', hours: [3, 1.5, 1.5, 1.5, 1.5, 2, 3] },
    ],
  },
  { id: 'blank', name: 'Start blank', blurb: 'Add your own tasks on the Plan tab', tasks: [] },
];

export function presetToData(preset: Preset): { tasks: AppTask[]; template: TemplateEntry[] } {
  const tasks: AppTask[] = [];
  const template: TemplateEntry[] = [];
  for (const p of preset.tasks) {
    const id = newId();
    tasks.push(
      p.tier === 'leisure'
        ? { id, name: p.name, tier: 'flexible', kind: 'leisure' }
        : { id, name: p.name, tier: p.tier },
    );
    p.hours.forEach((h, wd) => {
      if (h > 0) template.push({ taskId: id, weekday: wd as Weekday, minutes: Math.round(h * 60) });
    });
  }
  return { tasks, template };
}

/**
 * A believable sample: the Student preset plus three weeks of tracked days,
 * so the score, streak and insights have something to show. Local mode only.
 */
export function sampleData(settings: Settings, now: number): AppData {
  const { tasks, template } = presetToData(PRESETS[0]!);
  const today = localISODate(now);
  const sessions: StoredSession[] = [];
  const completions: AppData['completions'] = [];
  const sleep: AppData['sleep'] = [];
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const firstDay = addDays(weekDates(today, settings.weekStart)[0]!, -21);

  for (let date = firstDay; date < today; date = addDays(date, 1)) {
    const wd = new Date(atLocalTime(date)).getDay();
    let clock = atLocalTime(date, '08:00');
    for (const t of tasks) {
      const planned = template.find((e) => e.taskId === t.id && e.weekday === wd)?.minutes ?? 0;
      if (!planned) continue;
      const factor = t.tier === 'critical' ? 0.75 + rand() * 0.35 : 0.6 + rand() * 0.6;
      const used = Math.round(planned * factor);
      sessions.push({
        id: newId(),
        taskId: t.id,
        date,
        start: clock,
        end: clock + used * 60_000,
        source: rand() < 0.08 ? 'manual' : 'timer',
      });
      if (used <= planned && t.kind !== 'leisure' && rand() < 0.8)
        completions.push({ taskId: t.id, date, at: clock + used * 60_000 });
      clock += (used + 10) * 60_000;
    }
    const bed = atLocalTime(addDays(date, -1), '23:00') + Math.round((rand() - 0.4) * 80) * 60_000;
    sleep.push({ date, minutesSlept: Math.round(400 + rand() * 100), bedtimeMinuteOfDay: minuteOfDay(bed) });
  }
  sleep.push({ date: today, minutesSlept: 455, bedtimeMinuteOfDay: 23 * 60 + 10 });

  return {
    settings: { ...settings, onboarded: true },
    tasks,
    template,
    overrides: [],
    dayMeta: [],
    sessions,
    completions,
    sleep,
  };
}
