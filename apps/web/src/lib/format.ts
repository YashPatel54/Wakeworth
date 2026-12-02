import type { ISODate } from '@wakeworth/core';
import type { AppTask } from '../data/types';

/** 75 → "1h 15m", 45 → "45m", 120 → "2h". */
export function fmt(minutes: number): string {
  const m = Math.round(Math.abs(minutes));
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (!h) return `${r}m`;
  return r ? `${h}h ${r}m` : `${h}h`;
}

/** Signed: "+20m", "−1h 5m", "0m". */
export function sfmt(minutes: number): string {
  const r = Math.round(minutes);
  return (r > 0 ? '+' : r < 0 ? '−' : '') + fmt(minutes);
}

/** A countdown clock: "1:05:09" or "04:59". */
export function clock(minutes: number): string {
  const s = Math.floor(Math.abs(minutes) * 60);
  const h = Math.floor(s / 3600);
  const mm = String(Math.floor(s / 60) % 60).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}

export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function dayLabel(date: ISODate, opts: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  return new Date(y, m - 1, d).toLocaleDateString(undefined, opts);
}

export function tierLabel(t: AppTask): string {
  if (t.kind === 'leisure') return 'Leisure';
  return { critical: 'Critical', important: 'Important', flexible: 'Flexible' }[t.tier];
}

export function tierColor(t: AppTask): string {
  if (t.kind === 'leisure') return 'var(--indigo)';
  return { critical: 'var(--red)', important: 'var(--orange)', flexible: 'var(--green)' }[t.tier];
}

/** Hours for an input box: 90 → "1.5". */
export const toHours = (minutes: number) => String(Math.round((minutes / 60) * 100) / 100);
export const fromHours = (value: string) => Math.max(0, Math.min(1440, Math.round((Number(value) || 0) * 60)));

export const newId = () =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : 'xxxxxxxx-xxxx-4xxx-8xxx-xxxxxxxxxxxx'.replace(/x/g, () => ((Math.random() * 16) | 0).toString(16));
