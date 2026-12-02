import { useState } from 'react';
import type { Weekday } from '@wakeworth/core';
import { store, useStore } from '../data/store';
import type { Settings as SettingsT } from '../data/types';
import { fmt } from '../lib/format';
import { openSheet } from '../components/ui';
import {
  disableServerPush,
  enableNotifications,
  notificationsSupported,
  serverPushAvailable,
  serverPushOn,
} from '../lib/push';

export const SLEEP_OPTIONS = [360, 390, 420, 450, 480, 510, 540];
export const BUFFER_OPTIONS = [0, 30, 60, 90, 120, 150, 180];

export function SettingsFields({ value, onChange }: { value: SettingsT; onChange: (s: SettingsT) => void }) {
  return (
    <div className="list">
      <label className="field">
        <span>Sleep target</span>
        <select value={value.sleepTargetMinutes} onChange={(e) => onChange({ ...value, sleepTargetMinutes: Number(e.target.value) })}>
          {SLEEP_OPTIONS.map((m) => (
            <option key={m} value={m}>{fmt(m)} a night</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Bedtime <span className="meta">(closes your day)</span></span>
        <input type="time" value={value.bedtime} onChange={(e) => onChange({ ...value, bedtime: e.target.value || '23:00' })} />
      </label>
      <label className="field">
        <span>Daily buffer <span className="meta">(commutes, breaks)</span></span>
        <select value={value.bufferMinutes} onChange={(e) => onChange({ ...value, bufferMinutes: Number(e.target.value) })}>
          {BUFFER_OPTIONS.map((m) => (
            <option key={m} value={m}>{m ? fmt(m) : 'None'}{m === 90 ? ' (suggested)' : ''}</option>
          ))}
        </select>
      </label>
      <label className="field">
        <span>Week starts on</span>
        <select value={value.weekStart} onChange={(e) => onChange({ ...value, weekStart: Number(e.target.value) as Weekday })}>
          <option value={1}>Monday</option>
          <option value={0}>Sunday</option>
          <option value={6}>Saturday</option>
        </select>
      </label>
    </div>
  );
}

export function Settings() {
  const { data, mode, email } = useStore();
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    notificationsSupported ? Notification.permission : 'unsupported',
  );
  const [pushOn, setPushOn] = useState(serverPushOn);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  return (
    <>
      <h1>Settings</h1>
      <p className="sub">Changes apply right away.</p>
      <SettingsFields value={data.settings} onChange={(s) => store.saveSettings(s)} />

      <h2>Reminders</h2>
      <div className="list">
        <div className="field">
          <span>
            Notifications
            <span className="meta block">
              {perm === 'denied'
                ? 'Blocked in your browser settings.'
                : perm === 'unsupported'
                  ? 'Not supported here. On iPhone, add Wakeworth to your Home Screen first.'
                  : perm === 'granted' && pushOn
                    ? 'On. Reminders reach this device even when Wakeworth is closed.'
                    : perm === 'granted'
                      ? serverPushAvailable
                        ? 'Only while Wakeworth is open. Turn on to get them when it is closed too.'
                        : 'On while Wakeworth is open in a tab or installed.'
                      : 'Timer, bedtime and day-running-out reminders.'}
            </span>
          </span>
          {perm !== 'denied' && perm !== 'unsupported' && !(perm === 'granted' && (pushOn || !serverPushAvailable)) && (
            <button
              className="btn primary"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  setPerm(await enableNotifications());
                  setPushOn(serverPushOn());
                } catch (e) {
                  store.toast((e as Error).message);
                } finally {
                  setBusy(false);
                }
              }}
            >
              Turn on
            </button>
          )}
          {perm === 'granted' && pushOn && (
            <button
              className="btn"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                await disableServerPush().catch(() => {});
                setPushOn(false);
                setBusy(false);
              }}
            >
              Turn off
            </button>
          )}
        </div>
      </div>

      <h2>Account</h2>
      <div className="list">
        {mode === 'cloud' ? (
          <div className="field">
            <span>Signed in as <b>{email}</b><span className="meta block">Synced across your devices.</span></span>
            <button className="btn" onClick={() => void store.signOut()}>Sign out</button>
          </div>
        ) : (
          <>
            <div className="field">
              <span>Local mode<span className="meta block">Data stays in this browser. Add Supabase keys to sync devices.</span></span>
            </div>
            <div className="field">
              <span>Try the app with a sample week</span>
              <button
                className="btn"
                onClick={() =>
                  openSheet({
                    title: 'Load a sample week?',
                    body: 'This replaces your tasks, plan and history in this browser with sample data.',
                    actions: [{ label: 'Load sample', kind: 'danger', run: () => store.loadSample(data.settings) }, { label: 'Cancel' }],
                  })
                }
              >
                Load
              </button>
            </div>
            <div className="field">
              <span>Copy all data as JSON</span>
              <button
                className="btn"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(JSON.stringify(data, null, 2));
                    setCopied(true);
                  } catch {
                    store.toast('Copy was blocked by the browser.');
                  }
                }}
              >
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>
            <div className="field">
              <span>Erase everything and start over</span>
              <button
                className="btn danger"
                onClick={() =>
                  openSheet({
                    title: 'Erase all data?',
                    body: 'Tasks, plan and history in this browser are deleted. This cannot be undone.',
                    actions: [{ label: 'Erase', kind: 'danger', run: () => store.resetLocal() }, { label: 'Cancel' }],
                  })
                }
              >
                Erase
              </button>
            </div>
          </>
        )}
      </div>
    </>
  );
}
