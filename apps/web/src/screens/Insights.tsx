import { useMemo, useState } from 'react';
import { addDays, dayUsage, effectiveTier, weekDates } from '@wakeworth/core';
import { useNow, useStore } from '../data/store';
import type { AppData } from '../data/types';
import {
  coreSessions,
  firstActiveDate,
  history,
  localISODate,
  scoreFor,
  sortTasks,
  streakFrom,
  weekView,
} from '../lib/derive';
import { dayLabel, fmt, sfmt, tierColor, WEEKDAY_SHORT } from '../lib/format';
import { Icon, Segmented } from '../components/ui';

export function Insights() {
  const [tab, setTab] = useState<'week' | 'month'>('week');
  return (
    <>
      <Segmented
        label="Period"
        value={tab}
        onChange={setTab}
        options={[
          { value: 'week', label: 'Week' },
          { value: 'month', label: 'Month' },
        ]}
      />
      {tab === 'week' ? <Week /> : <Month />}
    </>
  );
}

function totals(data: AppData, dates: string[], now: number) {
  const sessions = coreSessions(data, now);
  const out: Record<string, number> = {};
  for (const d of dates) {
    for (const [id, u] of Object.entries(dayUsage(sessions, d))) out[id] = (out[id] ?? 0) + u.timer + u.manual;
  }
  return out;
}

function Week() {
  const { data } = useStore();
  const now = useNow(60_000);
  const today = localISODate(now);
  const [offset, setOffset] = useState(0);
  const anchor = addDays(today, offset * 7);
  const week = weekView(data, anchor, now);
  const first = firstActiveDate(data);
  const past = week.dates.filter((d) => d <= today);
  const scored = past.filter((d) => first && d >= first);
  const scores = Object.fromEntries(scored.map((d) => [d, scoreFor(data, d, week, now).score]));
  const values = Object.values(scores);
  const avg = values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
  const streak = useMemo(() => streakFrom(history(data, now, 56), data).current, [data, now]);

  const used = totals(data, past, now);
  const planned: Record<string, number> = {};
  for (const d of past) for (const [id, m] of Object.entries(week.plans[d] ?? {})) planned[id] = (planned[id] ?? 0) + m;
  const rows = sortTasks(data.tasks)
    .map((t) => ({ t, p: planned[t.id] ?? 0, u: used[t.id] ?? 0 }))
    .filter((r) => r.p || r.u);
  const max = Math.max(1, ...rows.map((r) => Math.max(r.p, r.u)));

  const critPlanned = rows.filter((r) => effectiveTier(r.t) === 'critical').reduce((a, r) => a + r.p, 0);
  const { totals: bank } = week.bank;
  const sleepLogs = data.sleep.filter((l) => past.includes(l.date));
  const avgSleep = sleepLogs.length ? sleepLogs.reduce((a, l) => a + l.minutesSlept, 0) / sleepLogs.length : null;
  const leisure = rows.filter((r) => r.t.kind === 'leisure').reduce((a, r) => a + r.u, 0);
  const byDiff = rows.filter((r) => r.p).sort((a, b) => b.u - b.p - (a.u - a.p));
  const over = byDiff[0];
  const under = byDiff[byDiff.length - 1];
  const oldest = addDays(today, -63);

  return (
    <>
      <div className="row week-nav">
        <button className="icon plain" onClick={() => setOffset(offset - 1)} disabled={week.dates[0]! <= oldest} aria-label="Previous week">
          {Icon.chevronLeft}
        </button>
        <h1 className="grow">{offset === 0 ? 'This week' : offset === -1 ? 'Last week' : `Week of ${dayLabel(week.dates[0]!, { month: 'short', day: 'numeric' })}`}</h1>
        <button className="icon plain" onClick={() => setOffset(offset + 1)} disabled={offset >= 0} aria-label="Next week">
          {Icon.chevronRight}
        </button>
      </div>
      <p className="sub">
        {past.length < 7 ? `${past.length} of 7 days so far` : `${dayLabel(week.dates[0]!, { month: 'short', day: 'numeric' })} – ${dayLabel(week.dates[6]!, { month: 'short', day: 'numeric' })}`}
        {avg !== null && ` · average Focus Score ${avg}`}
        {offset === 0 && ` · ${streak}-day streak`}
      </p>

      {!values.length ? (
        <div className="card meta">No tracked days in this week yet. Start a timer on the Today tab.</div>
      ) : (
        <>
          <div className="kpis">
            <div className="card"><div className="meta">Weekly balance</div><div className={`stat ${week.bank.weeklyBalance >= 0 ? 'pos' : 'neg'}`}>{sfmt(week.bank.weeklyBalance)}</div></div>
            <div className="card"><div className="meta">Critical protected</div><div className="stat">{critPlanned ? Math.round(100 * (1 - bank.criticalMissed / critPlanned)) : 100}%</div></div>
            <div className="card"><div className="meta">Time debt</div><div className={`stat ${bank.debt ? 'neg' : ''}`}>{fmt(bank.debt)}</div></div>
            <div className="card"><div className="meta">Sleep, nightly</div><div className="stat">{avgSleep === null ? '—' : fmt(avgSleep)}</div><div className="meta">target {fmt(data.settings.sleepTargetMinutes)}</div></div>
          </div>

          <h2>Focus Score by day</h2>
          <div className="card flush">
            <div className="days">
              {week.dates.map((d) => {
                const v = scores[d];
                return (
                  <div key={d}>
                    <b>{v ?? ''}</b>
                    <span
                      style={{
                        height: v ? `${v * 1.1}px` : 0,
                        background: v !== undefined && v < 70 ? 'var(--ink2)' : 'var(--blue)',
                        opacity: d === today ? 0.55 : 1,
                      }}
                    />
                    {WEEKDAY_SHORT[new Date(`${d}T12:00`).getDay()]}
                  </div>
                );
              })}
            </div>
          </div>

          <h2>Actual vs. plan (line marks the plan)</h2>
          <div className="list pad8">
            {rows.map(({ t, p, u }) => (
              <div className="hbar" key={t.id}>
                <div className="name ellipsis">{t.name}</div>
                <div className="track">
                  <i style={{ width: `${(u / max) * 100}%`, background: tierColor(t) }} />
                  <s style={{ left: `calc(${(p / max) * 100}% - 1px)` }} />
                </div>
                <div className="meta num">{fmt(u)} / {fmt(p)}</div>
              </div>
            ))}
          </div>

          <h2>Highlights</h2>
          <div className="list">
            {over && over.u > over.p && (
              <div className="item"><span className="dot" style={{ background: 'var(--red)' }} /><div>Biggest overrun: <b>{over.t.name}</b>, {fmt(over.u - over.p)} over plan.</div></div>
            )}
            {under && under.u < under.p && (
              <div className="item"><span className="dot" style={{ background: 'var(--green)' }} /><div>Biggest saver: <b>{under.t.name}</b>, {fmt(under.p - under.u)} under plan.</div></div>
            )}
            <div className="item"><span className="dot" style={{ background: 'var(--blue)' }} /><div>Banked {fmt(bank.saved)} and spent {fmt(bank.borrowed)} of it on overruns{bank.criticalMissed ? `; ${fmt(bank.criticalMissed)} of Critical time was missed` : ''}.</div></div>
            <div className="item"><span className="dot" style={{ background: 'var(--indigo)' }} /><div>You enjoyed {fmt(leisure)} of planned leisure.</div></div>
          </div>
        </>
      )}
    </>
  );
}

function Month() {
  const { data } = useStore();
  const now = useNow(60_000);
  const today = localISODate(now);
  const records = useMemo(() => history(data, now, 56), [data, now]);
  const thisWeekStart = weekDates(today, data.settings.weekStart)[0]!;
  const weeks = Array.from({ length: 8 }, (_, i) => addDays(thisWeekStart, -7 * (7 - i)));
  const weekAvg = weeks.map((start) => {
    const vals = records.filter((r) => r.date >= start && r.date < addDays(start, 7) && r.score).map((r) => r.score!.score);
    return { start, avg: vals.length ? Math.round(vals.reduce((a, b) => a + b, 0) / vals.length) : null };
  });

  const recent = Array.from({ length: 28 }, (_, i) => addDays(today, -27 + i));
  const before = Array.from({ length: 28 }, (_, i) => addDays(today, -55 + i));
  const now4 = totals(data, recent, now);
  const prev4 = totals(data, before, now);
  const rows = sortTasks(data.tasks)
    .map((t) => ({ t, cur: now4[t.id] ?? 0, prev: prev4[t.id] ?? 0 }))
    .filter((r) => r.cur || r.prev);

  const byWeekday = Array.from({ length: 7 }, (_, wd) => {
    const vals = records.filter((r) => r.score && !r.live && new Date(`${r.date}T12:00`).getDay() === wd).map((r) => r.score!.score);
    return { wd, avg: vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : null };
  }).filter((x) => x.avg !== null);
  const best = [...byWeekday].sort((a, b) => b.avg! - a.avg!)[0];
  const worst = [...byWeekday].sort((a, b) => a.avg! - b.avg!)[0];
  const leisure = rows.filter((r) => r.t.kind === 'leisure').reduce((a, r) => a + r.cur, 0);
  const hasData = weekAvg.some((w) => w.avg !== null);

  return (
    <>
      <h1>Last 4 weeks</h1>
      <p className="sub">Compared with the 4 weeks before.</p>
      {!hasData ? (
        <div className="card meta">Not enough history yet. Trends appear after your first week.</div>
      ) : (
        <>
          <h2>Average Focus Score by week</h2>
          <div className="card flush">
            <div className="days eight">
              {weekAvg.map((w) => (
                <div key={w.start}>
                  <b>{w.avg ?? ''}</b>
                  <span style={{ height: w.avg ? `${w.avg * 1.1}px` : 0, background: w.start === thisWeekStart ? 'var(--blue)' : 'var(--ink2)' }} />
                  {dayLabel(w.start, { month: 'numeric', day: 'numeric' })}
                </div>
              ))}
            </div>
          </div>

          <h2>Time per task</h2>
          <div className="list">
            {rows.map(({ t, cur, prev }) => (
              <div className="item" key={t.id}>
                <span className="dot" style={{ background: tierColor(t) }} />
                <div className="grow name">{t.name}</div>
                <div className="num">{fmt(cur)}</div>
                <div className={`num delta ${cur - prev > 0 ? 'pos' : cur - prev < 0 ? 'neg' : 'meta'}`}>{prev ? sfmt(cur - prev) : 'new'}</div>
              </div>
            ))}
          </div>

          <h2>Patterns</h2>
          <div className="list">
            {best && <div className="item"><span className="dot" style={{ background: 'var(--green)' }} /><div>Your strongest day is <b>{WEEKDAY_SHORT[best.wd]}</b>, averaging {Math.round(best.avg!)}.</div></div>}
            {worst && worst !== best && <div className="item"><span className="dot" style={{ background: 'var(--orange)' }} /><div>Your hardest day is <b>{WEEKDAY_SHORT[worst.wd]}</b>, averaging {Math.round(worst.avg!)}.</div></div>}
            <div className="item"><span className="dot" style={{ background: 'var(--indigo)' }} /><div>{fmt(leisure)} of leisure enjoyed in the last 4 weeks.</div></div>
          </div>
        </>
      )}
    </>
  );
}
