'use client';
// The guest's own request for a guest room. In-page messages only: no alert(), confirm() or prompt().
import { useState } from 'react';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayText = (d) => `${DOW[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const STATE = { requested: ['Waiting for the mess', ' wait'], confirmed: ['Confirmed', ''], rejected: ['Not available', ' off'], cancelled: ['Cancelled', ' off'] };

export default function AskStay({ token, p }) {
  const [booking, setBooking] = useState(p.booking);
  const [f, setF] = useState({ name: p.name, inDay: addDays(p.today, 1), inHm: '', outDay: addDays(p.today, 2), outHm: '', guests: 1, special: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  if (booking) {
    const [label, cls] = STATE[booking.status] || [booking.status, ''];
    return (
      <div className="inv-done">
        <div className="inv-box">
          <span className={`tag${cls}`}>{label}</span>
          <h2>{booking.status === 'requested' ? 'Your request has reached the mess.' : booking.status === 'confirmed' ? 'Your guest room is confirmed.' : 'Your request could not be met.'}</h2>
          <p className="small">Arrival {dayText(booking.inDay)} · Departure {dayText(booking.outDay)} · {booking.guests} {booking.guests > 1 ? 'people' : 'person'}</p>
          {booking.status === 'requested' && <p className="small">You get a WhatsApp when it is confirmed.</p>}
        </div>
        <p className="small center">To change your dates, please tell {p.invitedBy || 'the officer who invited you'}.</p>
      </div>
    );
  }
  if (p.expired) return <p className="inv-note">This link has expired. Please ask {p.invitedBy || 'the officer who invited you'} for a new one.</p>;

  async function send() {
    setErr(''); setBusy(true);
    try {
      const r = await fetch('/api/stay', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, ...f }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      setBooking({ status: 'requested', inDay: f.inDay, outDay: f.outDay, guests: Number(f.guests) });
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <div className="inv-form">
      {p.hint && <p className="inv-note">The dates {p.invitedBy || 'your host'} has in mind: {p.hint}</p>}
      <label className="field">Your name<input value={f.name} maxLength={160} onChange={set('name')} /></label>
      <div className="inv-two">
        <label className="field">Arrival<input type="date" value={f.inDay} min={p.today} onChange={set('inDay')} /></label>
        <label className="field">Time (IST, if known)<input type="time" value={f.inHm} onChange={set('inHm')} /></label>
        <label className="field">Departure<input type="date" value={f.outDay} min={f.inDay} onChange={set('outDay')} /></label>
        <label className="field">Time (IST, if known)<input type="time" value={f.outHm} onChange={set('outHm')} /></label>
      </div>
      <div className="field">People staying
        <div className="inv-count">
          <button className="ghost" aria-label="One fewer" onClick={() => setF({ ...f, guests: Math.max(1, f.guests - 1) })}>−</button>
          <output aria-live="polite">{f.guests}</output>
          <button className="ghost" aria-label="One more" onClick={() => setF({ ...f, guests: Math.min(20, f.guests + 1) })}>+</button>
        </div>
      </div>
      <label className="field">Anything the mess should know (optional)<input value={f.special} maxLength={300} placeholder="Arriving by road, food preference…" onChange={set('special')} /></label>
      {err && <p className="inv-err" role="alert">{err}</p>}
      <button className="primary" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send my request'}</button>
      <p className="small center">Mobile {p.mobile} is taken from your invitation. This link works until {p.until}.</p>
    </div>
  );
}
