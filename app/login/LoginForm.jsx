'use client';
import { useState, useRef, useEffect } from 'react';

async function call(body) {
  const r = await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}

const STATE_TEXT = {
  unknown: 'This number is not on the list for this unit. Ask your unit’s booking officer to add you.',
  pending: 'Your request is waiting for the booking officer. You will get a WhatsApp when it is approved.',
  not_open: 'This unit is still being set up. Only its Super Admins can sign in for now.',
};

export default function LoginForm({ unitName, paused }) {
  const [step, setStep] = useState('mobile');
  const [mobile, setMobile] = useState('');
  const [code, setCode] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [note, setNote] = useState('');
  const [wait, setWait] = useState(0);
  const codeRef = useRef(null);

  useEffect(() => { if (step === 'code') codeRef.current?.focus(); }, [step]);
  useEffect(() => { if (wait <= 0) return; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);

  const digits = mobile.replace(/\D/g, '').slice(-10);
  const ask = async (resend = false) => {
    setError(''); setNote('');
    if (digits.length !== 10) { setError('Enter your 10-digit mobile number.'); return; }
    setBusy(true);
    try {
      const r = await call({ action: 'code', mobile: digits, resend });
      if (r.state === 'sent') { setTo(r.to); setStep('code'); setWait(30); if (resend) setNote('A new code is on its way.'); }
      else setNote(STATE_TEXT[r.state] || STATE_TEXT.unknown);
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
          <p className="muted">We send a code to your WhatsApp. No password needed.</p>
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
      <button className="primary" type="submit" disabled={busy}>{busy ? 'Please wait…' : step === 'mobile' ? 'Send code on WhatsApp' : 'Sign in'}</button>
      {step === 'code' && (
        <button type="button" className="ghost" disabled={busy || wait > 0} onClick={() => ask(true)}>{wait > 0 ? `Send a new code in ${wait}s` : 'Send a new code'}</button>
      )}
    </form>
  );
}
