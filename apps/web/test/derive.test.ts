import { describe, expect, it } from 'vitest';
import { applyAll } from '../src/data/mutations';
import { EMPTY_DATA, type AppData } from '../src/data/types';
import { atLocalTime, bedtimeInstant, planFor, splitByDay, weekView } from '../src/lib/derive';
import { fromHours, toHours } from '../src/lib/format';

const MON = '2026-11-30';

function base(): AppData {
  return applyAll(EMPTY_DATA, [
    { type: 'taskPut', task: { id: 'study', name: 'Studying', tier: 'critical' } },
    { type: 'taskPut', task: { id: 'cook', name: 'Cooking', tier: 'flexible' } },
    { type: 'templateSet', taskId: 'study', weekday: 1, minutes: 120 },
    { type: 'templateSet', taskId: 'cook', weekday: 1, minutes: 60 },
    { type: 'settingsPut', settings: { ...EMPTY_DATA.settings, onboarded: true } },
  ]);
}

describe('splitByDay', () => {
  it('splits a session that crosses local midnight', () => {
    const start = atLocalTime(MON, '23:30');
    const end = atLocalTime('2026-12-01', '00:45');
    const parts = splitByDay(start, end);
    expect(parts.map((p) => p.date)).toEqual([MON, '2026-12-01']);
    expect((parts[0]!.end - parts[0]!.start) / 60_000).toBe(30);
    expect((parts[1]!.end - parts[1]!.start) / 60_000).toBe(45);
  });
});

describe('bedtimeInstant', () => {
  it('puts an after-midnight bedtime on the next calendar day', () => {
    expect(bedtimeInstant(MON, '23:00')).toBe(atLocalTime(MON, '23:00'));
    expect(bedtimeInstant(MON, '00:30')).toBe(atLocalTime('2026-12-01', '00:30'));
  });
});

describe('mutations and plans', () => {
  it('applies overrides over the template, and removing one restores it', () => {
    let d = applyAll(base(), [{ type: 'overrideSet', taskId: 'cook', date: MON, minutes: 0 }]);
    expect(planFor(d, MON, MON)).toEqual({ study: 120 });
    d = applyAll(d, [{ type: 'overrideSet', taskId: 'cook', date: MON, minutes: null }]);
    expect(planFor(d, MON, MON)).toEqual({ study: 120, cook: 60 });
  });

  it('drops archived tasks from today on, but keeps them in past days', () => {
    const d = applyAll(base(), [{ type: 'taskPut', task: { id: 'cook', name: 'Cooking', tier: 'flexible', archived: true } }]);
    expect(planFor(d, MON, MON)).toEqual({ study: 120 });
    expect(planFor(d, MON, '2026-12-01')).toEqual({ study: 120, cook: 60 });
  });

  it('feeds the running timer into the week bank', () => {
    const now = atLocalTime(MON, '12:00');
    const d = applyAll(base(), [
      { type: 'sessionsPut', sessions: [{ id: 'a', taskId: 'cook', date: MON, start: atLocalTime(MON, '10:00'), end: null, source: 'timer' }] },
    ]);
    const week = weekView(d, MON, now);
    // 2 h on a 1 h Flexible allowance, nothing banked yet → 1 h of debt.
    expect(week.bank.byDate[MON]!.debt).toBe(60);
  });
});

describe('hours inputs', () => {
  it('round-trips hours and minutes', () => {
    expect(toHours(90)).toBe('1.5');
    expect(fromHours('1.25')).toBe(75);
    expect(fromHours('abc')).toBe(0);
    expect(fromHours('30')).toBe(1440);
  });
});

describe('finishedDaySummaries', () => {
  it('summarises only days whose bedtime has passed', async () => {
    const { finishedDaySummaries } = await import('../src/lib/derive');
    const d = applyAll(base(), [
      { type: 'sessionsPut', sessions: [{ id: 's', taskId: 'study', date: MON, start: atLocalTime(MON, '09:00'), end: atLocalTime(MON, '11:00'), source: 'timer' }] },
    ]);
    expect(finishedDaySummaries(d, atLocalTime(MON, '22:00'))).toEqual([]);
    const rows = finishedDaySummaries(d, atLocalTime(MON, '23:30'));
    expect(rows.map((r) => r.date)).toEqual([MON]);
    expect(rows[0]!.critical).toBe(1);
  });
});
