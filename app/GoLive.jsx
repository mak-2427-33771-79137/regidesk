'use client';
// The Super Admin's bar on a unit that is not live yet: ask to go live, or see that it is waiting.
import { useState } from 'react';
import './golive.css';

export default function GoLive({ status, note }) {
  const [s, setS] = useState(status);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const ask = async () => {
    setBusy(true); setError('');
    try {
      const r = await fetch('/api/unit', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'golive' }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      if (j.status === 'live') { window.location.reload(); return; }
      setS(j.status);
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  if (s === 'live') return null;
  if (s === 'pending') {
    return <div className="gl pending" role="status"><span><b>Waiting for approval.</b> Your unit goes live once the platform team approves it. You can keep adding rooms and people.</span></div>;
  }
  return (
    <div className="gl" role="status">
      <span><b>Your unit is setting up.</b> Only you can sign in. Add rooms and people, then ask to go live.
        {note && <small>Platform team: {note}</small>}
        {error && <small>{error}</small>}</span>
      <button className="primary sm" disabled={busy} onClick={ask}>{busy ? 'Please wait…' : 'Ask to go live'}</button>
    </div>
  );
}
