'use client';
import { useState } from 'react';

export function LoginForm() {
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true); setErr('');
    const f = new FormData(e.currentTarget);
    const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: f.get('email'), password: f.get('password') }) });
    const j = await r.json().catch(() => ({}));
    if (r.ok) { window.location.href = j.role === 'ADMIN' ? '/admin' : '/vendor'; return; }
    setErr(j.error ?? 'Could not sign in.'); setBusy(false);
  }
  return (
    <form onSubmit={submit} className="mt-6 grid gap-4">
      <div><label className="label" htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="username" className="field" /></div>
      <div><label className="label" htmlFor="password">Password</label><input id="password" name="password" type="password" required autoComplete="current-password" className="field" /></div>
      {err && <p role="alert" className="text-[13px] text-red-700">{err}</p>}
      <button className="btn-dark" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
  );
}
