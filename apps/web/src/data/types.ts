import type {
  Completion,
  DayMeta,
  ISODate,
  PlanOverride,
  SleepLog,
  Task,
  TemplateEntry,
  Weekday,
} from '@wakeworth/core';

export interface Settings {
  weekStart: Weekday;
  sleepTargetMinutes: number;
  bufferMinutes: number;
  /** Local bedtime "HH:MM". Closes the day for the time bank. */
  bedtime: string;
  onboarded: boolean;
}

export const DEFAULT_APP_SETTINGS: Settings = {
  weekStart: 1,
  sleepTargetMinutes: 480,
  bufferMinutes: 90,
  bedtime: '23:00',
  onboarded: false,
};

/** A task in the app; archived tasks keep their history but leave the plan. */
export interface AppTask extends Task {
  archived?: boolean;
}

/** A tracked block of time. `end` is null while the timer is running. */
export interface StoredSession {
  id: string;
  taskId: string;
  date: ISODate;
  start: number;
  end: number | null;
  source: 'timer' | 'manual';
}

export interface AppData {
  settings: Settings;
  tasks: AppTask[];
  template: TemplateEntry[];
  overrides: PlanOverride[];
  dayMeta: DayMeta[];
  sessions: StoredSession[];
  completions: Completion[];
  sleep: SleepLog[];
}

export const EMPTY_DATA: AppData = {
  settings: DEFAULT_APP_SETTINGS,
  tasks: [],
  template: [],
  overrides: [],
  dayMeta: [],
  sessions: [],
  completions: [],
  sleep: [],
};

/** Every change the app can make. Both storage backends apply the same list. */
export type Mutation =
  | { type: 'sessionsPut'; sessions: StoredSession[] }
  | { type: 'sessionDelete'; id: string }
  | { type: 'completionSet'; taskId: string; date: ISODate; at: number | null }
  | { type: 'templateSet'; taskId: string; weekday: Weekday; minutes: number }
  | { type: 'overrideSet'; taskId: string; date: ISODate; minutes: number | null }
  | { type: 'dayMetaSet'; date: ISODate; vacation: boolean }
  | { type: 'taskPut'; task: AppTask }
  | { type: 'sleepPut'; log: SleepLog }
  | { type: 'settingsPut'; settings: Settings }
  | { type: 'replaceAll'; data: AppData };

/** A finished day's final numbers, kept for history. */
export interface DaySummary {
  date: ISODate;
  score: number;
  critical: number;
  adherence: number;
  sleep: number;
  focus: number;
  saved: number;
  borrowed: number;
  debt: number;
  criticalMissed: number;
}

export interface Repo {
  kind: 'local' | 'cloud';
  load(): Promise<AppData>;
  write(mutations: Mutation[]): Promise<void>;
  /** Store final numbers for finished days (cloud only). */
  saveSummaries?(rows: DaySummary[]): Promise<void>;
  /** Calls back when data changed elsewhere (another tab or device). */
  subscribe(onChange: () => void): () => void;
}
