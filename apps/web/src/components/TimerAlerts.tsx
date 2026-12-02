import { useEffect, useRef } from 'react';
import {
  BORROW_ORDER,
  CHECKIN_TIMEOUT_MINUTES,
  dayUsage,
  effectiveTier,
  isDayRunningOut,
  needsCheckIn,
  needsConfirmation,
  needsSecondConfirmation,
  TIME_LEFT_WARNING_MINUTES,
} from '@wakeworth/core';
import { store, useNow, useStore } from '../data/store';
import {
  bedtimeInstant,
  coreSessions,
  localISODate,
  planFor,
  runningSession,
  taskById,
  unfinishedCritical,
  weekView,
} from '../lib/derive';
import { fmt } from '../lib/format';
import { closeSheet, openSheet, sheetOpen } from './ui';
import { serverPushOn, showLocalNotification } from '../lib/push';

/**
 * Show an in-app toast. When the app is in the background, also show a system
 * notification, unless the server is already sending this device reminders.
 */
export function notify(text: string) {
  store.toast(text);
  if (document.hidden && !serverPushOn()) void showLocalNotification('Wakeworth', text).catch(() => {});
}

interface SessionFlags {
  warned: boolean;
  askedOverrun: boolean;
  nextCheckIn: number; // epoch ms; 0 = not yet scheduled
  checkInPromptAt: number | null;
}

const CHECKIN_REPEAT_MS = 60 * 60_000;
/** Estimate used for the "Are you sure?" check: one more block of work. */
const NEXT_BLOCK_MINUTES = 15;

export function TimerAlerts() {
  const { data, status } = useStore();
  const now = useNow(1000);
  const flags = useRef(new Map<string, SessionFlags>());
  const dayWarned = useRef<string | null>(null);

  useEffect(() => {
    if (status !== 'ready') return;
    const today = localISODate(now);
    const plan = planFor(data, today, today);

    // Day running out (no timer needed), once a day.
    const critLeft = unfinishedCritical(data, today, plan, now);
    const toBed = (bedtimeInstant(today, data.settings.bedtime) - now) / 60_000;
    if (dayWarned.current !== today && toBed > 0 && isDayRunningOut(critLeft, toBed)) {
      dayWarned.current = today;
      notify(`${fmt(critLeft)} of Critical work left and ${fmt(toBed)} until bedtime.`);
    }

    const run = runningSession(data);
    if (!run) return;
    const task = taskById(data, run.taskId);
    if (!task) return;
    let f = flags.current.get(run.id);
    if (!f) flags.current.set(run.id, (f = { warned: false, askedOverrun: false, nextCheckIn: 0, checkInPromptAt: null }));

    const planned = plan[task.id] ?? 0;
    const u = dayUsage(coreSessions(data, now), today)[task.id];
    const used = u ? u.timer + u.manual : 0;
    const sessionMinutes = (now - run.start) / 60_000;

    // An unanswered check-in pauses the timer where the user was last confirmed.
    if (f.checkInPromptAt && now - f.checkInPromptAt > CHECKIN_TIMEOUT_MINUTES * 60_000) {
      const at = f.checkInPromptAt;
      f.checkInPromptAt = null;
      closeSheet();
      store.stopTimer(at);
      notify(`Paused ${task.name} at ${new Date(at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })} — no answer to the check-in.`);
      return;
    }

    if (!f.warned && planned > TIME_LEFT_WARNING_MINUTES && used >= planned - TIME_LEFT_WARNING_MINUTES && used < planned) {
      f.warned = true;
      notify(`${TIME_LEFT_WARNING_MINUTES} minutes left on ${task.name}.`);
    }

    if (sheetOpen()) return;

    if (!f.askedOverrun && used >= planned) {
      f.askedOverrun = true;
      const tier = effectiveTier(task);
      const { bank } = weekView(data, today, now);
      const available = BORROW_ORDER[tier].reduce((sum, pool) => sum + bank.balance[pool], 0);
      notify(planned ? `Time's up for ${task.name}.` : `${task.name} isn't planned today.`);
      const keepGoing = () => {
        if (
          needsConfirmation(tier) &&
          needsSecondConfirmation({
            toTier: tier,
            minutes: NEXT_BLOCK_MINUTES,
            balance: bank.balance,
            unfinishedCriticalToday: critLeft > 0,
          })
        ) {
          openSheet({
            title: 'Are you sure?',
            body: `Your Critical tasks still need ${fmt(critLeft)} today, and this leaves under 30 minutes of saved time.`,
            actions: [
              { label: 'Wrap up instead', kind: 'primary', run: () => store.stopTimer() },
              { label: 'Yes, keep going', kind: 'danger' },
            ],
          });
        }
      };
      openSheet({
        title: planned ? `Time's up for ${task.name}` : `${task.name} isn't planned today`,
        body:
          available > 0
            ? `You have ${fmt(available)} of saved time this can use${tier === 'flexible' ? ' (Flexible savings only)' : ''}. Past that, extra minutes become time debt.`
            : 'No saved time can pay for this, so extra minutes become time debt.',
        actions: [
          { label: 'Wrap up', kind: 'primary', run: () => store.stopTimer() },
          { label: needsConfirmation(tier) && available > 0 ? 'Use saved time' : 'Keep going', run: keepGoing },
        ],
        onDismiss: keepGoing,
      });
      return;
    }

    if (
      !f.checkInPromptAt &&
      now >= f.nextCheckIn &&
      needsCheckIn({ usedTodayMinutes: used, allowanceMinutes: planned, currentSessionMinutes: sessionMinutes })
    ) {
      const promptAt = now;
      f.checkInPromptAt = promptAt;
      notify(`Still on ${task.name}?`);
      const answer = (stillGoing: boolean) => {
        f!.checkInPromptAt = null;
        f!.nextCheckIn = Date.now() + CHECKIN_REPEAT_MS;
        if (!stillGoing) store.stopTimer(promptAt);
      };
      openSheet({
        title: `Still on ${task.name}?`,
        body: `This session has run ${fmt(sessionMinutes)}. If you don't answer in ${CHECKIN_TIMEOUT_MINUTES} minutes, the timer pauses at this point.`,
        actions: [
          { label: 'Yes, still going', kind: 'primary', run: () => answer(true) },
          { label: 'No, I stopped', run: () => answer(false) },
        ],
        onDismiss: () => answer(true),
      });
    }
  }, [now, data, status]);

  return null;
}
