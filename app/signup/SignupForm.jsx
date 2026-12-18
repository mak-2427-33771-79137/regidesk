'use client';
import { useEffect, useRef, useState } from 'react';

async function call(body) {
  const r = await fetch('/api/signup', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}
const suggest = (name) => name.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 30);
const TINTS = ['#0F6B47', '#1F4E8C', '#7A1F2B', '#5B3A8C', '#8C5A12', '#2F3B36'];

export default function SignupForm({ domain }) {
  const [step, setStep] = useState(1); // 1 unit · 2 you · 3 code · 4 done
  const [f, setF] = useState({ unitName: '', slug: '', tint: TINTS[0], rank: '', name: '', mobile: '' });
  const [slugEdited, setSlugEdited] = useState(false);
  const [slugState, setSlugState] = useState(null); // null | { ok, problem }
  const [signup, setSignup] = useState(null);
  const [code, setCode] = useState('');
  const [done, setDone] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const codeRef = useRef(null);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));

  useEffect(() => { if (!slugEdited) setF((x) => ({ ...x, slug: suggest(x.unitName) })); }, [f.unitName, slugEdited]);
  useEffect(() => {
    if (!f.slug) { setSlugState(null); return undefined; }
    const t = setTimeout(() => call({ action: 'check', slug: f.slug }).then(setSlugState).catch(() => setSlugState(null)), 350);
    return () => clearTimeout(t);
  }, [f.slug]);
  useEffect(() => { if (step === 3) codeRef.current?.focus(); }, [step]);

  const next = async (e) => {
    e.preventDefault(); setError('');
    if (step === 1) {
      if (f.unitName.trim().length < 2) return setError('Enter your unit’s name.');
      if (!slugState?.ok) return setError(slugState?.problem || 'Choose the web address.');
      return setStep(2);
    }
    if (step === 2) {
      if (!f.name.trim()) return setError('Enter your name.');
      if (f.mobile.replace(/\D/g, '').slice(-10).length !== 10) return setError('Enter your 10-digit mobile number.');
      setBusy(true);
      try { setSignup(await call({ action: 'start', ...f })); setStep(3); } catch (err) { setError(err.message); }
      return setBusy(false);
    }
    return finish(code);
  };
  const finish = async (value) => {
    if (value.length !== 6) return setError('Enter the 6-digit code.');
    setBusy(true); setError('');
    try { setDone(await call({ action: 'finish', id: signup.id, code: value })); setStep(4); } catch (err) { setError(err.message); setCode(''); }
    return setBusy(false);
  };

  if (step === 4) {
    return (
      <div className="form-card rise">
        <span className="tag">Unit created</span>
        <h2>{f.unitName} is ready to set up</h2>
        <p className="muted">Your address is <b>{f.slug}.{domain}</b>. Sign in there as Super Admin and add your guest rooms and your people.</p>
        <p className="banner">Officers can sign in once the unit goes live.</p>
        {done?.url && <a className="primary btn-link" href={done.url}>Go to {f.slug}.{domain}</a>}
      </div>
    );
  }
  return (
    <form className="form-card rise" onSubmit={next} noValidate>
      <ol className="steps" aria-label="Steps">{['Your unit', 'You', 'Check'].map((s, i) => <li key={s} className={step === i + 1 ? 'on' : step > i + 1 ? 'done' : ''}>{s}</li>)}</ol>
      {step === 1 && <>
        <h2>Your unit</h2>
        <label className="field"><span>Unit name</span><input value={f.unitName} onChange={set('unitName')} maxLength={120} placeholder="21 Sikh" autoFocus /></label>
        <label className="field"><span>Web address</span>
          <div className="phone addr"><input value={f.slug} maxLength={30} onChange={(e) => { setSlugEdited(true); setF((x) => ({ ...x, slug: e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, '') })); }} aria-describedby="slug-note" /><span className="cc">.{domain}</span></div>
        </label>
        {slugState && <p id="slug-note" className={`slug-note ${slugState.ok ? 'ok' : 'bad'}`}>{slugState.ok ? '✓ Free' : slugState.problem}</p>}
        <div className="field"><span>Colour</span>
          <div className="tints" role="radiogroup" aria-label="Colour">{TINTS.map((t) => <button type="button" key={t} role="radio" aria-checked={f.tint === t} aria-label={t} className={f.tint === t ? 'on' : ''} style={{ background: t }} onClick={() => setF((x) => ({ ...x, tint: t }))} />)}</div>
        </div>
      </>}
      {step === 2 && <>
        <h2>You, the Super Admin</h2>
        <p className="muted">You will add rooms and people, and choose who approves. We check your mobile with a WhatsApp code.</p>
        <div className="ask-row">
          <label className="field"><span>Rank</span><input value={f.rank} onChange={set('rank')} maxLength={30} placeholder="Maj" /></label>
          <label className="field"><span>Name</span><input value={f.name} onChange={set('name')} maxLength={120} autoFocus /></label>
        </div>
        <label className="field"><span>Mobile number</span><div className="phone"><span className="cc">+91</span><input type="tel" inputMode="numeric" value={f.mobile} onChange={(e) => setF((x) => ({ ...x, mobile: e.target.value.replace(/[^\d ]/g, '').slice(0, 12) }))} placeholder="98123 45678" /></div></label>
      </>}
      {step === 3 && <>
        <h2>Enter the code</h2>
        <p className="muted">Sent on WhatsApp to {signup?.to}.</p>
        <label className="field"><span>6-digit code</span>
          <input ref={codeRef} className="code" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" value={code}
            onChange={(e) => { const v = e.target.value.replace(/\D/g, '').slice(0, 6); setCode(v); if (v.length === 6 && !busy) finish(v); }} />
        </label>
      </>}
      {error && <p className="banner bad" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Please wait…' : step === 1 ? 'Next' : step === 2 ? 'Send code on WhatsApp' : 'Create the unit'}</button>
      {step > 1 && <button type="button" className="link" onClick={() => { setError(''); setStep(step === 3 ? 2 : 1); setCode(''); }}>Back</button>}
    </form>
  );
}
