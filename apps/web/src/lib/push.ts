import { cloudConfigured, supabase } from '../data/cloud';

const VAPID_PUBLIC_KEY = import.meta.env.VITE_VAPID_PUBLIC_KEY as string | undefined;
const FLAG = 'wakeworth:serverPush';

export const notificationsSupported = typeof window !== 'undefined' && 'Notification' in window;
export const serverPushAvailable =
  cloudConfigured &&
  Boolean(VAPID_PUBLIC_KEY) &&
  typeof navigator !== 'undefined' &&
  'serviceWorker' in navigator &&
  typeof window !== 'undefined' &&
  'PushManager' in window;

export function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  navigator.serviceWorker.register('/sw.js').catch(() => {
    /* not available here (e.g. insecure origin); in-app reminders still work */
  });
}

/** Is this device receiving reminders from the server? */
export function serverPushOn(): boolean {
  try {
    return localStorage.getItem(FLAG) === '1';
  } catch {
    return false;
  }
}
function setFlag(on: boolean) {
  try {
    if (on) localStorage.setItem(FLAG, '1');
    else localStorage.removeItem(FLAG);
  } catch {
    /* ignore */
  }
}

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const pad = '='.repeat((4 - (base64url.length % 4)) % 4);
  const raw = atob((base64url + pad).replace(/-/g, '+').replace(/_/g, '/'));
  const bytes = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * Ask for permission and, where the server can send reminders, subscribe this
 * device so they arrive even when Wakeworth is closed.
 */
export async function enableNotifications(): Promise<NotificationPermission> {
  const permission = await Notification.requestPermission();
  if (permission !== 'granted' || !serverPushAvailable) return permission;
  const reg = await navigator.serviceWorker.ready;
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY!) }));
  const json = sub.toJSON();
  const { data: auth } = await supabase().auth.getUser();
  const { error } = await supabase()
    .from('push_subscriptions')
    .upsert(
      { user_id: auth.user?.id, endpoint: sub.endpoint, p256dh: json.keys?.p256dh, auth: json.keys?.auth },
      { onConflict: 'endpoint' },
    );
  if (error) throw new Error(`Couldn't save this device for reminders: ${error.message}`);
  setFlag(true);
  return permission;
}

export async function disableServerPush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const sub = await reg?.pushManager.getSubscription();
  if (sub) {
    await supabase().from('push_subscriptions').delete().eq('endpoint', sub.endpoint);
    await sub.unsubscribe();
  }
  setFlag(false);
}

/** A system notification from the app itself (used when the server isn't sending them). */
export async function showLocalNotification(title: string, body: string) {
  if (!notificationsSupported || Notification.permission !== 'granted') return;
  const reg = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : undefined;
  if (reg) await reg.showNotification(title, { body, icon: '/icon.svg' });
  else new Notification(title, { body, icon: '/icon.svg' });
}
