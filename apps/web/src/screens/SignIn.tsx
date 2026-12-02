import { useState } from 'react';
import { store } from '../data/store';

export function SignIn() {
  const [email, setEmail] = useState('');
  const [state, setState] = useState<'idle' | 'sending' | 'sent' | 'google' | 'error'>('idle');
  const [error, setError] = useState('');
  const busy = state === 'sending' || state === 'google';

  const google = async () => {
    setState('google');
    try {
      await store.signInWithGoogle(); // the page now leaves for Google
    } catch (err) {
      setError((err as Error).message);
      setState('error');
    }
  };

  return (
    <div className="onboard signin">
      <h1>Wakeworth</h1>
      <p className="sub">112 hours a week. Spend them on purpose.</p>
      {state === 'sent' ? (
        <div className="card">
          <div className="name">Check your email</div>
          <p className="meta">We sent a sign-in link to {email}. Open it in this browser to continue.</p>
          <button className="btn wide mt12" onClick={() => setState('idle')}>Use another way</button>
        </div>
      ) : (
        <div className="card">
          <button className="btn wide google" onClick={google} disabled={busy}>
            {state === 'google' ? 'Opening Google…' : 'Continue with Google'}
          </button>

          <div className="divider" role="separator"><span>or</span></div>

          <form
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
            <button className="btn primary wide mt12" disabled={busy}>
              {state === 'sending' ? 'Sending…' : 'Email me a sign-in link'}
            </button>
          </form>
          {state === 'error' && <p className="neg">{error}</p>}
          <p className="meta">No password needed. Your plan and timers sync across every device you sign in on.</p>
        </div>
      )}
    </div>
  );
}
