import { useState } from 'react';
import { store, useStore } from '../data/store';
import { PRESETS } from '../data/templates';
import { fmt } from '../lib/format';
import { SettingsFields } from './Settings';

export function Onboarding() {
  const { data, mode } = useStore();
  const [settings, setSettings] = useState(data.settings);
  const [preset, setPreset] = useState(PRESETS[0]!.id);
  const waking = (1440 - settings.sleepTargetMinutes) * 7;

  return (
    <div className="onboard">
      <h1>Make every waking hour count.</h1>
      <p className="sub">
        At {fmt(settings.sleepTargetMinutes)} of sleep a night you have {fmt(waking)} awake each week. Let's give them a plan.
      </p>

      <h2>Your day</h2>
      <SettingsFields value={settings} onChange={setSettings} />
      <p className="note">The buffer is untimed slack for commutes, breaks and switching tasks. 1.5 hours a day is a good start.</p>

      <h2>Start from a template</h2>
      <div className="list" role="radiogroup" aria-label="Template">
        {PRESETS.map((p) => (
          <label className="item pick" key={p.id}>
            <input type="radio" name="preset" checked={preset === p.id} onChange={() => setPreset(p.id)} />
            <div className="grow">
              <div className="name">{p.name}</div>
              <div className="meta">{p.blurb}</div>
            </div>
          </label>
        ))}
      </div>
      <p className="note">You can change every task, tier and hour on the Plan tab afterwards.</p>

      <div className="actions mt14">
        <button className="btn primary" onClick={() => store.finishOnboarding(settings, preset)}>
          Start my week
        </button>
        {mode === 'local' && (
          <button className="btn" onClick={() => store.loadSample(settings)}>
            Explore with a sample week instead
          </button>
        )}
      </div>
    </div>
  );
}
