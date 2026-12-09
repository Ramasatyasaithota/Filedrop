import { useState } from 'react';
import { api } from './api';

export default function Auth({ onAuth }) {
  const [mode, setMode] = useState('login');
  const [f, setF] = useState({ name: '', email: '', password: '' });
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setErr('');
    try {
      const d = await api(`/api/auth/${mode}`, { method: 'POST', body: f });
      onAuth(d.token, d.user);
    } catch (e2) { setErr(e2.message); }
    setBusy(false);
  };

  return (
    <main className="wrap narrow">
      <h1 className="logo big">FileDrop</h1>
      <p className="muted">Send big files to anyone, privately.</p>
      <form className="card" onSubmit={submit}>
        {mode === 'register' && <input placeholder="Your name" value={f.name} onChange={set('name')} required />}
        <input type="email" placeholder="Email" value={f.email} onChange={set('email')} required />
        <input type="password" placeholder="Password (8+ characters)" value={f.password} onChange={set('password')} required />
        {err && <div className="err">{err}</div>}
        <button disabled={busy}>{busy ? 'Please wait...' : mode === 'login' ? 'Log in' : 'Create account'}</button>
        <p className="muted switch" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setErr(''); }}>
          {mode === 'login' ? 'New here? Create an account' : 'Have an account? Log in'}
        </p>
      </form>
    </main>
  );
}
