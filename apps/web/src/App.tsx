import { useEffect, useState } from 'react';
import { useStore } from './data/store';
import { Icon, SheetHost, ToastHost } from './components/ui';
import { TimerAlerts } from './components/TimerAlerts';
import { Today } from './screens/Today';
import { Plan } from './screens/Plan';
import { Insights } from './screens/Insights';
import { Settings } from './screens/Settings';
import { Onboarding } from './screens/Onboarding';
import { SignIn } from './screens/SignIn';

export type View = 'today' | 'plan' | 'insights' | 'settings';
const VIEWS: { id: View; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'plan', label: 'Plan' },
  { id: 'insights', label: 'Insights' },
  { id: 'settings', label: 'Settings' },
];

const fromHash = (): View => {
  const v = window.location.hash.slice(1);
  return VIEWS.some((x) => x.id === v) ? (v as View) : 'today';
};

export function App() {
  const { status, data, error } = useStore();
  const [view, setView] = useState<View>(fromHash);

  useEffect(() => {
    const onHash = () => setView(fromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);

  const go = (v: View) => {
    setView(v);
    try {
      history.replaceState(null, '', `#${v}`);
    } catch {
      /* sandboxed */
    }
    window.scrollTo(0, 0);
  };

  if (status === 'loading') return <div className="splash" aria-busy="true">Wakeworth</div>;
  if (status === 'signedOut') return <><SignIn /><ToastHost /></>;
  if (status === 'error')
    return (
      <div className="onboard">
        <h1>Couldn't load your data</h1>
        <p className="sub">{error}</p>
        <button className="btn primary" onClick={() => window.location.reload()}>Try again</button>
      </div>
    );
  if (!data.settings.onboarded) return <><Onboarding /><SheetHost /><ToastHost /></>;

  return (
    <div className="shell">
      <nav aria-label="Sections">
        <div className="brand">
          Wakeworth<small>112 hours, on purpose</small>
        </div>
        {VIEWS.map((v) => (
          <button key={v.id} aria-current={view === v.id ? 'page' : undefined} onClick={() => go(v.id)}>
            {Icon[v.id]}
            {v.label}
          </button>
        ))}
      </nav>
      <main>
        {view === 'today' && <Today go={go} />}
        {view === 'plan' && <Plan />}
        {view === 'insights' && <Insights />}
        {view === 'settings' && <Settings />}
      </main>
      <TimerAlerts />
      <SheetHost />
      <ToastHost />
    </div>
  );
}
