import { useEffect, useState, useSyncExternalStore } from 'react';
import type { ISODate, SleepLog, Tier, Weekday } from '@wakeworth/core';
import { authErrorFromUrl, cleanAuthParams, cloudConfigured, createCloudRepo, supabase } from './cloud';
import { createLocalRepo } from './local';
import { applyAll } from './mutations';
import { PRESETS, presetToData, sampleData } from './templates';
import { EMPTY_DATA, type AppData, type AppTask, type Mutation, type Repo, type Settings, type StoredSession } from './types';
import { finishedDaySummaries, localISODate, runningSession, splitByDay } from '../lib/derive';
import { disableServerPush } from '../lib/push';
import { newId } from '../lib/format';

type Status = 'loading' | 'signedOut' | 'ready' | 'error';

export interface StoreState {
  status: Status;
  data: AppData;
  mode: 'local' | 'cloud';
  email: string | null;
  error: string | null;
  toast: { id: number; text: string } | null;
}

/** Sessions shorter than this are treated as accidental taps and dropped. */
const MIN_SESSION_MS = 30_000;

class Store {
  private state: StoreState = {
    status: 'loading',
    data: EMPTY_DATA,
    mode: cloudConfigured ? 'cloud' : 'local',
    email: null,
    error: null,
    toast: null,
  };
  private listeners = new Set<() => void>();
  private repo: Repo | null = null;
  private unsubscribe: (() => void) | null = null;
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private refreshWanted = false;

  get = () => this.state;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private set(patch: Partial<StoreState>) {
    this.state = { ...this.state, ...patch };
    this.listeners.forEach((fn) => fn());
  }

  toast(text: string) {
    this.set({ toast: { id: Date.now(), text } });
  }

  async boot() {
    if (!cloudConfigured) return this.start(createLocalRepo(), null);
    const auth = supabase().auth;
    const signInError = authErrorFromUrl();
    // Also finishes a sign-in that just redirected back here (Google or email link).
    const { data } = await auth.getSession();
    cleanAuthParams();
    if (data.session) await this.start(createCloudRepo(data.session.user.id), data.session.user.email ?? null);
    else {
      this.set({ status: 'signedOut' });
      if (signInError) this.toast(`Sign-in didn't finish: ${signInError}`);
    }
    auth.onAuthStateChange((_event, session) => {
      if (session && this.state.email !== (session.user.email ?? null))
        void this.start(createCloudRepo(session.user.id), session.user.email ?? null);
      if (!session) {
        this.unsubscribe?.();
        this.repo = null;
        this.set({ status: 'signedOut', data: EMPTY_DATA, email: null });
      }
    });
  }

  private async start(repo: Repo, email: string | null) {
    this.unsubscribe?.();
    this.repo = repo;
    this.set({ status: 'loading', email });
    try {
      const data = await repo.load();
      this.set({ status: 'ready', data, error: null });
      this.unsubscribe = repo.subscribe(() => void this.refresh());
      if (repo.saveSummaries) void repo.saveSummaries(finishedDaySummaries(data, Date.now())).catch(() => {});
    } catch (e) {
      this.set({ status: 'error', error: (e as Error).message });
    }
  }

  /** Reload from storage; waits until this device's own writes have landed. */
  async refresh() {
    if (!this.repo) return;
    if (this.pending > 0) {
      this.refreshWanted = true;
      return;
    }
    try {
      this.set({ data: await this.repo.load() });
    } catch {
      /* keep showing what we have */
    }
  }

  /** Apply changes on screen at once, then save them in order. */
  commit(mutations: Mutation[]) {
    if (!mutations.length || !this.repo) return;
    this.set({ data: applyAll(this.state.data, mutations) });
    const repo = this.repo;
    this.pending++;
    this.queue = this.queue
      .then(() => repo.write(mutations))
      .catch((e: Error) => {
        this.toast(e.message || 'Could not save that change.');
        this.refreshWanted = true;
      })
      .finally(() => {
        this.pending--;
        if (this.pending === 0 && this.refreshWanted) {
          this.refreshWanted = false;
          void this.refresh();
        }
      });
  }

  // ------------------------------------------------------------ actions

  private closeSession(s: StoredSession, end: number): Mutation[] {
    if (end - s.start < MIN_SESSION_MS) return [{ type: 'sessionDelete', id: s.id }];
    const parts = splitByDay(s.start, end);
    return [
      {
        type: 'sessionsPut',
        sessions: parts.map((p, i) => ({ ...s, id: i === 0 ? s.id : newId(), date: p.date, start: p.start, end: p.end })),
      },
    ];
  }

  startTimer(taskId: string) {
    const now = Date.now();
    const running = runningSession(this.state.data);
    if (running?.taskId === taskId) return;
    const ms: Mutation[] = running ? this.closeSession(running, now) : [];
    ms.push({
      type: 'sessionsPut',
      sessions: [{ id: newId(), taskId, date: localISODate(now), start: now, end: null, source: 'timer' }],
    });
    this.commit(ms);
  }

  stopTimer(end = Date.now()) {
    const running = runningSession(this.state.data);
    if (running) this.commit(this.closeSession(running, Math.max(running.start, end)));
  }

  toggleDone(taskId: string, date: ISODate) {
    const done = this.state.data.completions.some((c) => c.taskId === taskId && c.date === date);
    const running = runningSession(this.state.data);
    const ms: Mutation[] = !done && running?.taskId === taskId ? this.closeSession(running, Date.now()) : [];
    ms.push({ type: 'completionSet', taskId, date, at: done ? null : Date.now() });
    this.commit(ms);
  }

  addManual(taskId: string, minutes: number, date: ISODate) {
    const end = date === localISODate(Date.now()) ? Date.now() : new Date(`${date}T21:00`).getTime();
    this.commit([
      {
        type: 'sessionsPut',
        sessions: [{ id: newId(), taskId, date, start: end - minutes * 60_000, end, source: 'manual' }],
      },
    ]);
  }

  setTemplate(taskId: string, weekday: Weekday, minutes: number) {
    this.commit([{ type: 'templateSet', taskId, weekday, minutes }]);
  }

  setOverride(taskId: string, date: ISODate, minutes: number | null) {
    this.commit([{ type: 'overrideSet', taskId, date, minutes }]);
  }

  /** Vacation: every non-leisure task goes to 0 that day; turning it off restores the plan. */
  setVacation(date: ISODate, on: boolean) {
    const ms: Mutation[] = [{ type: 'dayMetaSet', date, vacation: on }];
    for (const t of this.state.data.tasks) {
      if (t.archived) continue;
      if (on && t.kind !== 'leisure') ms.push({ type: 'overrideSet', taskId: t.id, date, minutes: 0 });
      if (!on && this.state.data.overrides.some((o) => o.taskId === t.id && o.date === date))
        ms.push({ type: 'overrideSet', taskId: t.id, date, minutes: null });
    }
    this.commit(ms);
  }

  addTask(name: string, tier: Tier | 'leisure') {
    const task: AppTask =
      tier === 'leisure'
        ? { id: newId(), name, tier: 'flexible', kind: 'leisure' }
        : { id: newId(), name, tier };
    this.commit([{ type: 'taskPut', task }]);
  }

  updateTask(task: AppTask) {
    this.commit([{ type: 'taskPut', task }]);
  }

  archiveTask(task: AppTask) {
    const running = runningSession(this.state.data);
    const ms: Mutation[] = running?.taskId === task.id ? this.closeSession(running, Date.now()) : [];
    ms.push({ type: 'taskPut', task: { ...task, archived: true } });
    this.commit(ms);
  }

  logSleep(log: SleepLog) {
    this.commit([{ type: 'sleepPut', log }]);
  }

  saveSettings(settings: Settings) {
    this.commit([{ type: 'settingsPut', settings }]);
  }

  finishOnboarding(settings: Settings, presetId: string) {
    const preset = PRESETS.find((p) => p.id === presetId) ?? PRESETS[PRESETS.length - 1]!;
    const { tasks, template } = presetToData(preset);
    this.commit([
      ...tasks.map((task): Mutation => ({ type: 'taskPut', task })),
      ...template.map((e): Mutation => ({ type: 'templateSet', taskId: e.taskId, weekday: e.weekday, minutes: e.minutes })),
      { type: 'settingsPut', settings: { ...settings, onboarded: true } },
    ]);
  }

  loadSample(settings: Settings) {
    this.commit([{ type: 'replaceAll', data: sampleData(settings, Date.now()) }]);
  }

  resetLocal() {
    this.commit([{ type: 'replaceAll', data: EMPTY_DATA }]);
  }

  async signIn(email: string) {
    const { error } = await supabase().auth.signInWithOtp({
      email,
      options: { emailRedirectTo: window.location.origin },
    });
    if (error) throw error;
  }

  /** Leaves for Google's sign-in page; Supabase sends the user back here. */
  async signInWithGoogle() {
    const { error } = await supabase().auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: window.location.origin,
        queryParams: { prompt: 'select_account' },
      },
    });
    if (error) throw error;
  }

  async signOut() {
    // Stop this device getting the signed-out account's reminders.
    await disableServerPush().catch(() => {});
    await supabase().auth.signOut();
  }
}

export const store = new Store();

export function useStore(): StoreState {
  return useSyncExternalStore(store.subscribe, store.get);
}

/** The current time, updated every `ms` (once a second by default). */
export function useNow(ms = 1000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(id);
  }, [ms]);
  return now;
}

export type { Weekday };
