'use client';
// Book a room › Guest fills it in: send the guest a link (WhatsApp from your phone) to ask for a room themselves.
// Their request comes to Approvals as yours. In-page dialogs and toasts only.
import { useCallback, useEffect, useState } from 'react';
import { call } from './ui.jsx';
import './invite.css';

const waLink = (x) => `https://wa.me/91${x.mobile}?text=${encodeURIComponent(x.wa)}`;
const when = (iso) => new Date(iso).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: 'numeric', month: 'short' });

/** The switch above the booking form: "I fill it in" shows the form as before. */
export function BookSwitch({ children, say }) {
  const [mode, setMode] = useState('me');
  return (
    <>
      <div className="bk-seg" role="group" aria-label="Who fills in the booking">
        <button className={mode === 'me' ? 'on' : ''} aria-pressed={mode === 'me'} onClick={() => setMode('me')}>I fill it in</button>
        <button className={mode === 'guest' ? 'on' : ''} aria-pressed={mode === 'guest'} onClick={() => setMode('guest')}>Guest fills it in</button>
      </div>
      {mode === 'me' ? children : <GuestFills say={say} />}
    </>
  );
}

function GuestFills({ say }) {
  const [f, setF] = useState({ name: '', mobile: '', hint: '', days: 7 });
  const [made, setMade] = useState(null);
  const [mine, setMine] = useState([]);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const load = useCallback(async () => { try { setMine((await call('stay.mine')).invites); } catch { /* the list is extra */ } }, []);
  useEffect(() => { load(); }, [load]);
  async function make(e) {
    e.preventDefault(); setBusy(true);
    try { const r = await call('stay.invite', { ...f, days: Number(f.days) }); setMade(r.invite); setF({ name: '', mobile: '', hint: '', days: 7 }); load(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  }
  return (
    <div className="bk-form">
      <h2>Invite a guest to ask for a room</h2>
      <p className="bk-none small" style={{ margin: 0 }}>Send your guest a link. They choose their own dates and details, and it comes to Approvals as your guest’s request.</p>
      {made ? (
        <div className="bk-form plain">
          <b>Ready for {made.name}</b>
          <div className="wa-preview"><div>{made.wa}</div></div>
          <a className="primary" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }} href={waLink(made)} target="_blank" rel="noreferrer">Send on WhatsApp</a>
          <button className="ghost" onClick={() => setMade(null)}>Invite another guest</button>
        </div>
      ) : (
        <form className="bk-form plain" onSubmit={make}>
          <label className="field">Guest’s name<input required value={f.name} maxLength={160} placeholder="Rank and name" onChange={set('name')} /></label>
          <label className="field">Guest’s mobile (10 digits)<input required value={f.mobile} inputMode="tel" placeholder="98XXX XXXXX" onChange={set('mobile')} /></label>
          <label className="field">Dates, if you know them (optional)<input value={f.hint} maxLength={80} placeholder="Around 8–10 Jan" onChange={set('hint')} /></label>
          <label className="field">Link works for<select value={f.days} onChange={set('days')} style={{ height: 48, borderRadius: 14, border: '1px solid #D6D9CF', padding: '0 12px', font: 'inherit', fontSize: 16 }}>
            {[1, 3, 7, 14].map((n) => <option key={n} value={n}>{n} day{n > 1 ? 's' : ''}</option>)}
          </select></label>
          <button className="primary" disabled={busy}>{busy ? 'Making the link…' : 'Make the link'}</button>
        </form>
      )}
      {mine.length > 0 && (
        <div className="stay-mine">
          <h3 className="bk-sub">Guests you invited</h3>
          <ul className="bk-list">
            {mine.map((x) => (
              <li key={x.id} className="bk-req">
                <span><b>{x.name}</b><small>{x.used ? 'Sent their request: see My bookings' : x.expired ? 'Link expired' : `Link works until ${when(x.expires)}`}{x.hint ? ` · ${x.hint}` : ''}</small></span>
                {!x.used && !x.expired && <a className="wa-btn" href={waLink(x)} target="_blank" rel="noreferrer">Send again</a>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
