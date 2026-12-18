'use client';
// The screenshot upload on a band booking's page. In-page messages only (no alert()).
import { useState } from 'react';

export default function PayUpload({ token, done: done0, kind }) {
  const [file, setFile] = useState(null);
  const [ref, setRef] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(done0);
  const send = async (e) => {
    e.preventDefault();
    if (!file) { setErr('Choose the payment screenshot.'); return; }
    setBusy(true); setErr('');
    const fd = new FormData();
    fd.append('token', token); fd.append('file', file); fd.append('ref', ref);
    try {
      const r = await fetch('/api/pay', { method: 'POST', body: fd });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      setDone(true); setFile(null);
    } catch (x) { setErr(x.message); } finally { setBusy(false); }
  };
  return (
    <form className="pay-up" onSubmit={send}>
      {done && <p className="okline" role="status">✓ Screenshot received. The unit will check it and confirm. You can upload again if it was the wrong one.</p>}
      <label className="pay-file">
        <input type="file" accept="image/*,application/pdf" onChange={(e) => { setFile(e.target.files?.[0] || null); setErr(''); }} />
        <span>{file ? file.name : `Choose the ${kind} payment screenshot`}</span>
      </label>
      <label className="field">UTR / transaction ID (optional)<input value={ref} maxLength={60} onChange={(e) => setRef(e.target.value)} /></label>
      {err && <p className="pay-err" role="alert">{err}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Uploading…' : done ? 'Upload again' : 'Upload screenshot'}</button>
    </form>
  );
}
