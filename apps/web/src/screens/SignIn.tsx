import { useState } from 'react';
import { store } from '../data/store';

export function SignIn() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [error, setError] = useState('');

  return (
    <div className="onboard signin">
      <h1>Wakeworth</h1>
      <p className="sub">112 hours a week. Spend them on purpose.</p>
      {state === 'sent' ? (
        <div className="card">
          <div className="name">Check your email</div>
          <p className="meta">We sent a sign-in link to {email}. Open it on this device to continue.</p>
        </div>
      ) : (
        <form
          className="card"
          onSubmit={async (e) => {
            e.preventDefault();
            setState('sending');
            try {
              await store.signIn(email.trim());
              setState('sent');
            } catch (err) {
              setError((err as Error).message);
              setState('error');
            }
          }}
        >
          <label className="stack-label">
            Email
            <input type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </label>
          {state === 'error' && <p className="neg">{error}</p>}
          <button className="btn primary wide mt12" disabled={state === 'sending'}>
            {state === 'sending' ? 'Sending…' : 'Email me a sign-in link'}
          </button>
          <p className="meta">No password needed. Your plan and timers sync across every device you sign in on.</p>
        </form>
      )}
    </div>
  );
}
