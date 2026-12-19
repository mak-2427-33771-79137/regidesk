'use client';
import { useState, useRef, useEffect } from 'react';
import { GoogleMark } from '../ui.jsx';

async function call(body) {
  const r = await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}

const STATE_TEXT = {
  unknown: 'This number is not on the list for this unit yet.',
  pending: 'Your request is waiting for the CO or Super Admin. Sign in here once they have approved it.',
  not_open: 'This unit is still being set up. Only its Super Admins can sign in for now.',
};

export default function LoginForm({ unitName, paused, google }) {
  const [step, setStep] = useState('mobile');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(0);
  const [askable, setAskable] = useState(false);
  const [who, setWho] = useState({ rank: '', name: '' });
  const codeRef = useRef(null);

  useEffect(() => { if (step === 'code') codeRef.current?.focus(); }, [step]);
  useEffect(() => { // back from Google with a reason (e.g. not linked yet)
    try { const m = sessionStorage.getItem('rd_gerr'); if (m) { sessionStorage.removeItem('rd_gerr'); setError(m); } } catch { /* private mode */ }
  }, []);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const digits = mobile.replace(/\D/g, '').slice(-10);
  const ask = async (resend = false) => {
    setError(''); setNote(''); setAskable(false);
    if (digits.length !== 10) { setError('Enter your 10-digit mobile number.'); return; }
    setBusy(true);
    try {
      const r = await call({ action: 'code', mobile: digits, resend });
      if (r.state === 'sent') { setTo(r.to); setStep('code'); setWait(30); if (resend) setNote('A new code is on its way.'); }
      else { setNote(STATE_TEXT[r.state] || STATE_TEXT.unknown); setAskable(r.state === 'unknown'); }
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const askAccess = async () => {
    setError('');
    if (!who.name.trim()) { setError('Enter your name.'); return; }
    setBusy(true);
    try {
      const r = await call({ action: 'access', mobile: digits, ...who });
      setAskable(false);
      setNote(r.state === 'active' ? 'You are already on the list. Send the code again.' : STATE_TEXT.pending);
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  const verify = async (value = code) => {
    setError('');
    if (value.length !== 6) { setError('Enter the 6-digit code.'); return; }
    setBusy(true);
    try { await call({ action: 'verify', mobile: digits, code: value }); window.location.replace('/'); return; }
    catch (e) { setError(e.message); setCode(''); codeRef.current?.focus(); }
    setBusy(false);
  };

  if (paused) return <div className="form-card rise"><h2>Booking is paused</h2><p className="muted">{unitName} has paused booking for now. Please contact your unit.</p></div>;

  return (
    <form className="form-card rise" noValidate onSubmit={(e) => { e.preventDefault(); if (step === 'mobile') ask(); else verify(); }}>
      {step === 'mobile' ? (
        <>
          <h2>Sign in</h2>
          {google ? (
            <>
              <a className="gbtn-link" href="/api/auth/google?mode=login"><GoogleMark />Continue with Google</a>
              <p className="muted small center">Works after you link Google in My account.</p>
              <div className="or"><span />or use WhatsApp<span /></div>
            </>
          ) : <p className="muted">We send a code to your WhatsApp. No password needed.</p>}
          <label className="field">
            <span>Mobile number</span>
            <div className="phone">
              <span className="cc">+91</span>
              <input type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="98123 45678" value={mobile}
                onChange={(e) => setMobile(e.target.value.replace(/[^\d ]/g, '').slice(0, 12))} aria-invalid={!!error} autoFocus />
            </div>
          </label>
        </>
      ) : (
        <>
          <h2>Enter the code</h2>
          <p className="muted">Sent on WhatsApp to {to}. <button type="button" className="link" onClick={() => { setStep('mobile'); setCode(''); setError(''); setNote(''); }}>Change number</button></p>
          <label className="field">
            <span>6-digit code</span>
            <input ref={codeRef} className="code" type="text" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" value={code}
              onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); if (v.length === 6 && !busy) verify(v); }} aria-invalid={!!error} />
          </label>
        </>
      )}
      {error && <p className="banner bad" role="alert">{error}</p>}
      {note && <p className="banner" role="status">{note}</p>}
      {askable && step === 'mobile' && (
        <div className="ask rise">
          <p className="muted">Ask {unitName} for access. The CO or Super Admin will approve it.</p>
          <div className="ask-row">
            <label className="field"><span>Rank</span><input value={who.rank} maxLength={30} placeholder="Capt" onChange={(e) => setWho((x) => ({ ...x, rank: e.target.value }))} /></label>
            <label className="field"><span>Name</span><input value={who.name} maxLength={120} placeholder="Your name" onChange={(e) => setWho((x) => ({ ...x, name: e.target.value }))} /></label>
          </div>
          <button type="button" className="ghost" disabled={busy} onClick={askAccess}>Ask for access</button>
        </div>
      )}
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : step === 'mobile' ? 'Send code on WhatsApp' : 'Sign in'}</button>
      {step === 'code' && (
        <button type="button" className="ghost" disabled={busy || wait > 0} onClick={() => ask(true)}>{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
      )}
    </form>
  );
}
