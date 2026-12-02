import { useMemo, useState } from 'react';
import { addDays, dayUsage, effectiveTier, isDayRunningOut, weekDates } from '@wakeworth/core';
import { store, useNow, useStore } from '../data/store';
import type { AppData } from '../data/types';
import {
  activeTasks,
  bedtimeInstant,
  coreSessions,
  history,
  localISODate,
  minuteOfDay,
  runningSession,
  scoreFor,
  sortTasks,
  streakFrom,
  taskById,
  unfinishedCritical,
  weekView,
} from '../lib/derive';
import { clock, dayLabel, fmt, sfmt, tierColor, tierLabel } from '../lib/format';
import { closeSheet, Icon, openSheet, Ring } from '../components/ui';
import type { View } from '../App';

const SLEEP_KEY = 'wakeworth:sleepStart';

export function Today({ go }: { go: (v: View) => void }) {
  const { data } = useStore();
  const now = useNow(1000);
  const today = localISODate(now);
  const week = weekView(data, today, now);
  const plan = week.plans[today] ?? {};
  const usage = dayUsage(coreSessions(data, now), today);
  const score = scoreFor(data, today, week, now);
  const minute = Math.floor(now / 60_000);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const streak = useMemo(() => streakFrom(history(data, now, 42), data).current, [data, minute]);
  const day = week.bank.byDate[today] ?? { saved: 0, debt: 0 };
  const run = runningSession(data);
  const done = (id: string) => data.completions.some((c) => c.taskId === id && c.date === today);
  const used = (id: string) => (usage[id] ? usage[id]!.timer + usage[id]!.manual : 0);

  const tasks = sortTasks(data.tasks.filter((t) => (plan[t.id] ?? 0) > 0 || used(t.id) > 0));
  const critLeft = unfinishedCritical(data, today, plan, now);
  const toBed = (bedtimeInstant(today, data.settings.bedtime) - now) / 60_000;
  const vacation = data.dayMeta.some((m) => m.date === today && m.vacation);
  const dates = weekDates(today, data.settings.weekStart);
  const lastDay = dates[6] === today && new Date(now).getHours() >= 17;

  const start = (id: string) => {
    if (run && run.taskId !== id) {
      const cur = taskById(data, run.taskId)!;
      const next = taskById(data, id)!;
      openSheet({
        title: `Pause ${cur.name} and start ${next.name}?`,
        body: done(cur.id) ? undefined : 'Switching mid-task counts toward focus quality. The first 3 switches each day are free.',
        actions: [
          { label: `Start ${next.name}`, kind: 'primary', run: () => store.startTimer(id) },
          { label: `Keep going on ${cur.name}` },
        ],
      });
    } else store.startTimer(id);
  };

  return (
    <>
      <h1>{dayLabel(today, { weekday: 'long' })}</h1>
      <p className="sub">
        {dayLabel(today, { month: 'long', day: 'numeric' })}
        {toBed > 0 ? ` · ${fmt(toBed)} until bedtime` : ' · past bedtime'}
      </p>

      {critLeft > 0 && toBed > 0 && isDayRunningOut(critLeft, toBed) && (
        <div className="banner">
          {fmt(critLeft)} of Critical work left and {fmt(toBed)} before bedtime. Start now to protect it.
        </div>
      )}
      {vacation && <div className="banner info">Vacation day. Your streak is paused, so enjoy it.</div>}
      {lastDay && (
        <div className="banner info row">
          <span className="grow">Last day of the week. Same plan next week, or any changes?</span>
          <button className="btn small" onClick={() => go('plan')}>Review plan</button>
        </div>
      )}

      <div className="grid2">
        <TimerCard data={data} now={now} />
        <div className="stack-gap">
          <div className="card ringwrap">
            <Ring value={score.score} />
            <div>
              <div className="name">Focus Score</div>
              <div className="meta">{bandText(score.band)} so far today</div>
              <div className="meta mt6">{streak}-day streak</div>
            </div>
          </div>
          <div className="card two">
            <div>
              <div className="meta">Saved today</div>
              <div className={`stat ${tone(day.saved - day.debt)}`}>{sfmt(day.saved - day.debt)}</div>
            </div>
            <div>
              <div className="meta">This week</div>
              <div className={`stat ${tone(week.bank.weeklyBalance)}`}>{sfmt(week.bank.weeklyBalance)}</div>
            </div>
          </div>
        </div>
      </div>

      <SleepCard data={data} now={now} />

      <h2>Today's plan, most important first</h2>
      <div className="list">
        {tasks.length === 0 && (
          <div className="item meta">
            Nothing planned today.&nbsp;
            <button className="link" onClick={() => go('plan')}>Open the plan</button>
          </div>
        )}
        {tasks.map((t) => {
          const p = plan[t.id] ?? 0;
          const u = used(t.id);
          const manual = usage[t.id]?.manual ?? 0;
          const isDone = done(t.id);
          const running = run?.taskId === t.id;
          const over = u > p;
          return (
            <div className="item" key={t.id}>
              <span className="dot" style={{ background: tierColor(t) }} />
              <div className="grow">
                <div className="name">
                  {t.name}
                  {manual > 0 && <span className="meta"> · {fmt(manual)} added by hand</span>}
                </div>
                <div className="meta">
                  {fmt(u)} of {fmt(p)}
                  {isDone ? ' · done' : over ? ` · ${fmt(u - p)} over` : ''}
                </div>
                <div className="bar">
                  <i style={{ width: `${Math.min(100, p ? (u / p) * 100 : 100)}%`, background: over ? 'var(--red)' : tierColor(t) }} />
                </div>
              </div>
              <button
                className="icon play"
                onClick={() => (running ? store.stopTimer() : start(t.id))}
                aria-label={`${running ? 'Pause' : 'Start'} ${t.name}`}
              >
                {running ? Icon.pause : Icon.play}
              </button>
              <button
                className={`icon check ${isDone ? 'on' : ''}`}
                onClick={() => store.toggleDone(t.id, today)}
                aria-label={`${isDone ? 'Undo done for' : 'Mark done'} ${t.name}`}
                aria-pressed={isDone}
              >
                {Icon.check}
              </button>
            </div>
          );
        })}
      </div>
      <div className="row mt12">
        <button className="btn onbg" onClick={() => openAddTime(data, today)}>Add forgotten time</button>
      </div>
    </>
  );
}

const tone = (m: number) => (Math.round(m) > 0 ? 'pos' : Math.round(m) < 0 ? 'neg' : '');
const bandText = (b: string) => ({ 'locked-in': 'Locked in', 'on-track': 'On track', 'off-track': 'Off track' })[b] ?? b;

function TimerCard({ data, now }: { data: AppData; now: number }) {
  const run = runningSession(data);
  if (!run) {
    return (
      <div className="card timer idle">
        <div className="name big-name">Nothing running</div>
        <div className="meta lead">
          Pick a task below and give it your full attention. Only one timer runs at a time, on every device.
        </div>
      </div>
    );
  }
  const task = taskById(data, run.taskId)!;
  const today = localISODate(now);
  const plan = weekView(data, today, now).plans[today] ?? {};
  const p = plan[task.id] ?? 0;
  const u = dayUsage(coreSessions(data, now), today)[task.id];
  const used = u ? u.timer + u.manual : 0;
  const left = p - used;
  const isDone = data.completions.some((c) => c.taskId === task.id && c.date === today);
  return (
    <div className="card timer">
      <div className="row">
        <span className="dot" style={{ background: tierColor(task) }} />
        <span className="name grow">{task.name}</span>
        <span className="chip">{tierLabel(task)}</span>
      </div>
      <div>
        <div className={`big ${left < 0 ? 'over' : ''}`} aria-live="off">
          {left < 0 ? '+' : ''}
          {clock(left)}
        </div>
        <div className="meta">{left < 0 ? 'over your allowance' : `left of ${fmt(p)} today`}</div>
      </div>
      <div className="bar thick">
        <i style={{ width: `${Math.min(100, p ? (used / p) * 100 : 100)}%`, background: left < 0 ? 'var(--red)' : tierColor(task) }} />
      </div>
      <div className="row mt-auto">
        <button className="btn" onClick={() => store.stopTimer()}>Pause</button>
        {!isDone && (
          <button className="btn primary" onClick={() => store.toggleDone(task.id, today)}>
            Mark done{effectiveTier(task) !== 'critical' && left > 0 ? ` · save ${fmt(left)}` : ''}
          </button>
        )}
      </div>
    </div>
  );
}

function SleepCard({ data, now }: { data: AppData; now: number }) {
  const today = localISODate(now);
  const [pending, setPending] = useState<number | null>(() => {
    try {
      const v = localStorage.getItem(SLEEP_KEY);
      return v ? Number(v) : null;
    } catch {
      return null;
    }
  });
  const [bed, setBed] = useState(data.settings.bedtime);
  const [wake, setWake] = useState('07:00');
  const logged = data.sleep.find((l) => l.date === today);
  const hour = new Date(now).getHours();

  const savePending = (v: number | null) => {
    setPending(v);
    try {
      if (v === null) localStorage.removeItem(SLEEP_KEY);
      else localStorage.setItem(SLEEP_KEY, String(v));
    } catch {
      /* ignore */
    }
  };

  if (pending && now - pending < 16 * 3600_000) {
    const slept = (now - pending) / 60_000;
    if (hour >= 4 && hour < 15) {
      return (
        <div className="card row mt14">
          <div className="grow">
            <div className="name">Good morning</div>
            <div className="meta">Asleep since {new Date(pending).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</div>
          </div>
          <button
            className="btn primary"
            onClick={() => {
              store.logSleep({ date: today, minutesSlept: Math.round(slept), bedtimeMinuteOfDay: minuteOfDay(pending) });
              savePending(null);
            }}
          >
            I'm up · {fmt(slept)}
          </button>
        </div>
      );
    }
    return (
      <div className="card row mt14">
        <div className="grow meta">Sleep timer started. Tap "I'm up" in the morning.</div>
        <button className="btn" onClick={() => savePending(null)}>Cancel</button>
      </div>
    );
  }

  if (!logged && hour >= 4 && hour < 15) {
    const [bh, bm] = bed.split(':').map(Number) as [number, number];
    const [wh, wm] = wake.split(':').map(Number) as [number, number];
    const bedMin = bh * 60 + bm;
    const minutes = (wh * 60 + wm - bedMin + 1440) % 1440;
    return (
      <div className="card mt14">
        <div className="name">How did you sleep?</div>
        <div className="meta">Sleep is 20% of today's score.</div>
        <div className="row wrap mt12">
          <label className="inline">Bed <input type="time" value={bed} onChange={(e) => setBed(e.target.value || '23:00')} /></label>
          <label className="inline">Up <input type="time" value={wake} onChange={(e) => setWake(e.target.value || '07:00')} /></label>
          <button
            className="btn primary"
            onClick={() => store.logSleep({ date: today, minutesSlept: minutes, bedtimeMinuteOfDay: bedMin })}
          >
            Save · {fmt(minutes)}
          </button>
        </div>
      </div>
    );
  }

  if (hour >= 20 || hour < 3) {
    return (
      <div className="card row mt14">
        <div className="grow">
          <div className="name">Heading to bed?</div>
          <div className="meta">Logs tonight's sleep for tomorrow's score.</div>
        </div>
        <button className="btn" onClick={() => savePending(now)}>Going to sleep</button>
      </div>
    );
  }
  return null;
}

function AddTime({ data, today }: { data: AppData; today: string }) {
  const tasks = sortTasks(activeTasks(data));
  const [taskId, setTaskId] = useState(tasks[0]?.id ?? '');
  const [minutes, setMinutes] = useState(30);
  const [date, setDate] = useState(today);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (taskId && minutes > 0) {
          store.addManual(taskId, minutes, date);
          store.toast(`Added ${fmt(minutes)} to ${taskById(data, taskId)?.name}.`);
        }
        closeSheet();
      }}
    >
      <p className="meta">Forgot the timer? Add it here, today or yesterday. Time added by hand counts half toward your score.</p>
      <div className="list inset">
        <label className="field">
          <span>Task</span>
          <select value={taskId} onChange={(e) => setTaskId(e.target.value)}>
            {tasks.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Day</span>
          <select value={date} onChange={(e) => setDate(e.target.value)}>
            <option value={today}>Today</option>
            <option value={addDays(today, -1)}>Yesterday</option>
          </select>
        </label>
        <label className="field">
          <span>Minutes</span>
          <input type="number" min={5} max={600} step={5} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} />
        </label>
      </div>
      <div className="actions">
        <button className="btn primary" type="submit" disabled={!taskId}>Add time</button>
        <button className="btn" type="button" onClick={closeSheet}>Cancel</button>
      </div>
    </form>
  );
}

function openAddTime(data: AppData, today: string) {
  openSheet({ title: 'Add forgotten time', body: <AddTime data={data} today={today} />, actions: [] });
}
