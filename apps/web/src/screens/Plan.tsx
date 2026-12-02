import { useEffect, useState } from 'react';
import { addDays, resolveDayPlan, weekDates, type ISODate, type Tier, type Weekday } from '@wakeworth/core';
import { store, useNow, useStore } from '../data/store';
import type { AppTask } from '../data/types';
import { activeTasks, localISODate, sortTasks } from '../lib/derive';
import { dayLabel, fmt, fromHours, tierColor, tierLabel, toHours, WEEKDAY_SHORT } from '../lib/format';
import { openSheet, Segmented } from '../components/ui';

type Mode = 'this' | 'next' | 'template';
const TIER_CYCLE: (Tier | 'leisure')[] = ['critical', 'important', 'flexible', 'leisure'];

export function Plan() {
  const { data } = useStore();
  const now = useNow(60_000);
  const today = localISODate(now);
  const [mode, setMode] = useState<Mode>('template');
  const s = data.settings;
  const waking = 1440 - s.sleepTargetMinutes;
  const tasks = sortTasks(activeTasks(data));

  const weekStartDate = weekDates(today, s.weekStart)[0]!;
  const dates = mode === 'template' ? [] : weekDates(addDays(weekStartDate, mode === 'next' ? 7 : 0), s.weekStart);
  const columns: { key: string; weekday: Weekday; date: ISODate | null }[] =
    mode === 'template'
      ? Array.from({ length: 7 }, (_, i) => {
          const wd = ((s.weekStart + i) % 7) as Weekday;
          return { key: `wd${wd}`, weekday: wd, date: null };
        })
      : dates.map((d) => ({ key: d, weekday: new Date(`${d}T12:00`).getDay() as Weekday, date: d }));

  const templateMin = (taskId: string, wd: Weekday) =>
    data.template.find((e) => e.taskId === taskId && e.weekday === wd)?.minutes ?? 0;
  const plans = Object.fromEntries(
    columns.filter((c) => c.date).map((c) => [c.date!, resolveDayPlan(data.template, data.overrides, c.date!)]),
  );
  const cellMin = (taskId: string, c: (typeof columns)[number]) =>
    c.date ? (plans[c.date]![taskId] ?? 0) : templateMin(taskId, c.weekday);
  const overridden = (taskId: string, date: ISODate) =>
    data.overrides.some((o) => o.taskId === taskId && o.date === date);
  const isVacation = (date: ISODate) => data.dayMeta.some((m) => m.date === date && m.vacation);

  const setCell = (taskId: string, c: (typeof columns)[number], minutes: number) => {
    if (!c.date) return store.setTemplate(taskId, c.weekday, minutes);
    store.setOverride(taskId, c.date, minutes === templateMin(taskId, c.weekday) ? null : minutes);
  };

  const cycleTier = (t: AppTask) => {
    const cur = t.kind === 'leisure' ? 'leisure' : t.tier;
    const next = TIER_CYCLE[(TIER_CYCLE.indexOf(cur) + 1) % TIER_CYCLE.length]!;
    store.updateTask(next === 'leisure' ? { ...t, tier: 'flexible', kind: 'leisure' } : { ...t, tier: next, kind: 'task' });
  };

  const remove = (t: AppTask) =>
    openSheet({
      title: `Remove ${t.name}?`,
      body: 'It leaves your plan from today. Time already tracked stays in your history.',
      actions: [{ label: 'Remove', kind: 'danger', run: () => store.archiveTask(t) }, { label: 'Cancel' }],
    });

  return (
    <>
      <h1>Plan</h1>
      <p className="sub">
        {fmt(waking * 7)} awake each week at {fmt(s.sleepTargetMinutes)} of sleep a night. Hours per day.
      </p>
      <Segmented
        label="Which plan"
        value={mode}
        onChange={setMode}
        options={[
          { value: 'template', label: 'Every week' },
          { value: 'this', label: 'This week' },
          { value: 'next', label: 'Next week' },
        ]}
      />
      <p className="note">
        {mode === 'template'
          ? 'Your repeating week. Changes apply from today and every week after.'
          : 'Changes here apply to these dates only; your repeating week stays the same. Blue cells differ from it.'}
      </p>

      <div className="list">
        <div className="scroll">
          <table className="plan">
            <thead>
              <tr>
                <th>Task</th>
                {columns.map((c) => (
                  <th key={c.key} className={c.date === today ? 'today' : ''}>
                    <div>{WEEKDAY_SHORT[c.weekday]}</div>
                    {c.date && <div className="meta">{dayLabel(c.date, { day: 'numeric' })}</div>}
                    {c.date && c.date >= today && (
                      <button
                        className={`chip vac ${isVacation(c.date) ? 'on' : ''}`}
                        aria-pressed={isVacation(c.date)}
                        onClick={() => store.setVacation(c.date!, !isVacation(c.date!))}
                      >
                        Vacation
                      </button>
                    )}
                  </th>
                ))}
                <th>Week</th>
                <th aria-label="Remove" />
              </tr>
            </thead>
            <tbody>
              {tasks.map((t) => (
                <tr key={t.id}>
                  <td>
                    <div className="row tight">
                      <button className="chip tier" style={{ background: tierColor(t) }} onClick={() => cycleTier(t)} aria-label={`Importance: ${tierLabel(t)}. Tap to change.`}>
                        {tierLabel(t)}
                      </button>
                      <NameInput task={t} />
                    </div>
                  </td>
                  {columns.map((c) => (
                    <td key={c.key} className={`${c.date === today ? 'today' : ''} ${c.date && overridden(t.id, c.date) ? 'changed' : ''}`}>
                      <HoursInput
                        minutes={cellMin(t.id, c)}
                        disabled={c.date !== null && c.date < today}
                        label={`${t.name}, ${WEEKDAY_SHORT[c.weekday]}`}
                        onCommit={(m) => setCell(t.id, c, m)}
                      />
                    </td>
                  ))}
                  <td className="meta num">{fmt(columns.reduce((a, c) => a + cellMin(t.id, c), 0))}</td>
                  <td>
                    <button className="btn danger small" onClick={() => remove(t)} aria-label={`Remove ${t.name}`}>
                      ✕
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr className="free">
                <td>Unassigned after {fmt(s.bufferMinutes)} buffer</td>
                {columns.map((c) => {
                  const free = waking - s.bufferMinutes - tasks.reduce((a, t) => a + cellMin(t.id, c), 0);
                  return (
                    <td key={c.key} className={`${free < 0 ? 'neg' : ''} ${c.date === today ? 'today' : ''}`}>
                      {free < 0 ? '−' : ''}
                      {fmt(free)}
                    </td>
                  );
                })}
                <td />
                <td />
              </tr>
            </tfoot>
          </table>
        </div>
        <AddTask />
      </div>
      <p className="note">Tap a tier label to change it. A red total means that day is over-planned.</p>
    </>
  );
}

function HoursInput({
  minutes,
  disabled,
  label,
  onCommit,
}: {
  minutes: number;
  disabled?: boolean;
  label: string;
  onCommit: (m: number) => void;
}) {
  const [value, setValue] = useState(toHours(minutes));
  useEffect(() => setValue(toHours(minutes)), [minutes]);
  const commit = () => {
    const m = fromHours(value);
    if (m !== minutes) onCommit(m);
    else setValue(toHours(minutes));
  };
  return (
    <input
      className="hours"
      type="number"
      inputMode="decimal"
      min={0}
      max={24}
      step={0.25}
      value={value}
      disabled={disabled}
      aria-label={`${label}, hours`}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function NameInput({ task }: { task: AppTask }) {
  const [name, setName] = useState(task.name);
  useEffect(() => setName(task.name), [task.name]);
  return (
    <input
      className="name-input"
      value={name}
      maxLength={60}
      aria-label="Task name"
      onChange={(e) => setName(e.target.value)}
      onBlur={() => {
        const n = name.trim();
        if (n && n !== task.name) store.updateTask({ ...task, name: n });
        else setName(task.name);
      }}
      onKeyDown={(e) => e.key === 'Enter' && (e.target as HTMLInputElement).blur()}
    />
  );
}

function AddTask() {
  const [name, setName] = useState('');
  const [tier, setTier] = useState<Tier | 'leisure'>('flexible');
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        const n = name.trim();
        if (!n) return;
        store.addTask(n, tier);
        setName('');
      }}
    >
      <input value={name} onChange={(e) => setName(e.target.value)} placeholder="New task, e.g. Reading" aria-label="New task name" maxLength={60} className="grow" />
      <select value={tier} onChange={(e) => setTier(e.target.value as Tier | 'leisure')} aria-label="Importance">
        <option value="critical">Critical</option>
        <option value="important">Important</option>
        <option value="flexible">Flexible</option>
        <option value="leisure">Leisure</option>
      </select>
      <button className="btn primary">Add task</button>
    </form>
  );
}
