import { applyAll } from './mutations';
import { EMPTY_DATA, type AppData, type Mutation, type Repo } from './types';

const KEY = 'wakeworth:data:v1';

function read(): AppData {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) return { ...EMPTY_DATA, ...(JSON.parse(raw) as AppData) };
  } catch {
    /* storage unavailable or corrupt: start empty */
  }
  return EMPTY_DATA;
}

function persist(data: AppData) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data));
  } catch {
    /* storage full or blocked: keep working in memory */
  }
}

/** Local mode: everything stays in this browser's storage. */
export function createLocalRepo(): Repo {
  return {
    kind: 'local',
    async load() {
      return read();
    },
    async write(mutations: Mutation[]) {
      persist(applyAll(read(), mutations));
    },
    subscribe(onChange) {
      // Keep several tabs in step, like devices would be with sync.
      const handler = (e: StorageEvent) => {
        if (e.key === KEY) onChange();
      };
      window.addEventListener('storage', handler);
      return () => window.removeEventListener('storage', handler);
    },
  };
}
