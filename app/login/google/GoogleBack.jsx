'use client';
import { useEffect, useState } from 'react';

export default function GoogleBack() {
  const [error, setError] = useState('');
  const [mode, setMode] = useState('login');
  useEffect(() => {
    const p = new URLSearchParams(window.location.hash.slice(1));
    const m = p.get('m') === 'link' ? 'link' : 'login';
    setMode(m);
    history.replaceState(null, '', window.location.pathname); // the token leaves the address bar at once
    (async () => {
      const r = await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: m === 'link' ? 'google.link' : 'google', credential: p.get('c') || '' }) });
      const j = await r.json().catch(() => ({}));
      if (r.ok) { window.location.replace(m === 'link' ? '/#google-linked' : '/'); return; }
      const msg = j.error || 'Google sign-in did not work. Please try again.';
      // not linked yet and the like: back to the sign-in page, which shows why beside the WhatsApp form
      if (m === 'login') { try { sessionStorage.setItem('rd_gerr', msg); window.location.replace('/login'); return; } catch { /* show it here */ } }
      setError(msg);
    })();
  }, []);
  return (
    <div className="card">
      {error ? (
        <>
          <h1>{mode === 'link' ? 'Google is not linked' : 'Not signed in'}</h1>
          <p className="banner bad" role="alert" style={{ margin: '12px 0' }}>{error}</p>
          <p><a href={mode === 'link' ? '/' : '/login'}>{mode === 'link' ? 'Back to the app' : 'Sign in with the WhatsApp code'}</a></p>
        </>
      ) : <><h1>Signing you in…</h1><p>One moment.</p></>}
    </div>
  );
}
