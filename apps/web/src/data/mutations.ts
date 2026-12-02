import type { AppData, Mutation } from './types';

/** Apply one change to app data, returning new data (never mutates the input). */
export function applyMutation(data: AppData, m: Mutation): AppData {
  switch (m.type) {
    case 'sessionsPut': {
      const ids = new Set(m.sessions.map((s) => s.id));
      return { ...data, sessions: [...data.sessions.filter((s) => !ids.has(s.id)), ...m.sessions] };
    }
    case 'sessionDelete':
      return { ...data, sessions: data.sessions.filter((s) => s.id !== m.id) };
    case 'completionSet': {
      const rest = data.completions.filter((c) => !(c.taskId === m.taskId && c.date === m.date));
      return {
        ...data,
        completions: m.at === null ? rest : [...rest, { taskId: m.taskId, date: m.date, at: m.at }],
      };
    }
    case 'templateSet': {
      const rest = data.template.filter((e) => !(e.taskId === m.taskId && e.weekday === m.weekday));
      return {
        ...data,
        template: m.minutes > 0 ? [...rest, { taskId: m.taskId, weekday: m.weekday, minutes: m.minutes }] : rest,
      };
    }
    case 'overrideSet': {
      const rest = data.overrides.filter((o) => !(o.taskId === m.taskId && o.date === m.date));
      return {
        ...data,
        overrides: m.minutes === null ? rest : [...rest, { taskId: m.taskId, date: m.date, minutes: m.minutes }],
      };
    }
    case 'dayMetaSet': {
      const rest = data.dayMeta.filter((d) => d.date !== m.date);
      return { ...data, dayMeta: m.vacation ? [...rest, { date: m.date, vacation: true }] : rest };
    }
    case 'taskPut': {
      const exists = data.tasks.some((t) => t.id === m.task.id);
      return {
        ...data,
        tasks: exists ? data.tasks.map((t) => (t.id === m.task.id ? m.task : t)) : [...data.tasks, m.task],
      };
    }
    case 'sleepPut':
      return { ...data, sleep: [...data.sleep.filter((l) => l.date !== m.log.date), m.log] };
    case 'settingsPut':
      return { ...data, settings: m.settings };
    case 'replaceAll':
      return m.data;
  }
}

export function applyAll(data: AppData, ms: Mutation[]): AppData {
  return ms.reduce(applyMutation, data);
}
