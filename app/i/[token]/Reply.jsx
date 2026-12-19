'use client';
// The guest's reply on their invitation page. In-page messages only: no alert(), confirm() or prompt().
import { useState } from 'react';

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayText = (d) => `${DOW[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1]}`;
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const ROOM = { requested: 'Waiting for the mess', confirmed: 'Confirmed', rejected: 'Not available', cancelled: 'Withdrawn' };

export default function Reply({ token, p }) {
  const [shown, setShown] = useState(p);
  const [editing, setEditing] = useState(!p.reply && p.open);
  const [reply, setReply] = useState(p.reply || '');
  const [coming, setComing] = useState(p.coming || p.people);
  const [room, setRoom] = useState(!!p.roomIn);
  const [inDay, setIn] = useState(p.roomIn || addDays(p.day, -1));
  const [outDay, setOut] = useState(p.roomOut || addDays(p.day, 1));
  const [note, setNote] = useState(p.note || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  async function send() {
    setErr('');
    if (!reply) { setErr('Choose Coming or Not coming.'); return; }
    setBusy(true);
    try {
      const r = await fetch('/api/invite', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token, reply, coming, note, room: reply === 'yes' && room ? { inDay, outDay } : null }) });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
      const roomState = reply === 'yes' && room && !j.roomKept ? { status: shown.room?.status === 'confirmed' ? 'confirmed' : 'requested', inDay, outDay } : shown.room?.status === 'confirmed' ? shown.room : null;
      setShown({ ...shown, reply, coming: reply === 'yes' ? coming : 0, note, roomIn: room ? inDay : '', roomOut: room ? outDay : '', room: roomState, replied: new Date().toISOString() });
      setEditing(false);
    } catch (e) { setErr(e.message); } finally { setBusy(false); }
  }

  if (!editing) {
    const s = shown;
    return (
      <div className="inv-done">
        {s.reply ? (
          <div className="inv-box">
            <span className={`tag${s.reply === 'no' ? ' off' : ''}`}>{s.reply === 'yes' ? `Coming · ${s.coming} ${s.coming > 1 ? 'people' : 'person'}` : 'Not coming'}</span>
            <h2>{s.reply === 'yes' ? 'Thank you. We look forward to seeing you.' : 'Thank you for letting us know.'}</h2>
            {s.note && <p className="small">Your note: {s.note}</p>}
          </div>
        ) : <div className="inv-box"><h2>Replies have closed</h2><p className="small">Please call the mess if your plans have changed.</p></div>}
        {s.room && (
          <div className="inv-box">
            <b>Guest room</b>
            <p className="small">Arrival {dayText(s.room.inDay)} · Departure {dayText(s.room.outDay)}</p>
            <span className={`tag${s.room.status === 'confirmed' ? '' : ' wait'}`}>{ROOM[s.room.status] || s.room.status}</span>
            {s.room.status === 'requested' && <p className="small">You get a WhatsApp when it is confirmed.</p>}
          </div>
        )}
        {p.open && <button className="ghost" onClick={() => setEditing(true)}>Change my reply</button>}
        {p.open && p.replyBy && <p className="small center">You can change your reply until {p.replyBy}.</p>}
      </div>
    );
  }

  return (
    <div className="inv-form">
      <h2>Jai Hind {p.name}, will you come?</h2>
      <div className="inv-two">
        <button className={reply === 'yes' ? 'primary' : 'ghost'} aria-pressed={reply === 'yes'} onClick={() => setReply('yes')}>Coming</button>
        <button className={reply === 'no' ? 'primary' : 'ghost'} aria-pressed={reply === 'no'} onClick={() => setReply('no')}>Not coming</button>
      </div>
      {reply === 'yes' && p.people > 1 && (
        <div className="field">How many people, with you
          <div className="inv-count">
            <button className="ghost" aria-label="One fewer" onClick={() => setComing(Math.max(1, coming - 1))}>−</button>
            <output aria-live="polite">{coming}</output>
            <button className="ghost" aria-label="One more" onClick={() => setComing(Math.min(p.people, coming + 1))}>+</button>
          </div>
        </div>
      )}
      {reply === 'yes' && p.offerRoom && (
        <>
          <label className="bk-check"><input type="checkbox" checked={room} onChange={(e) => setRoom(e.target.checked)} /> I need a guest room</label>
          {room && (
            <div className="inv-two">
              <label className="field">Arrival<input type="date" value={inDay} min={addDays(p.day, -7)} max={p.day} onChange={(e) => setIn(e.target.value)} /></label>
              <label className="field">Departure<input type="date" value={outDay} min={p.day} max={addDays(p.day, 7)} onChange={(e) => setOut(e.target.value)} /></label>
            </div>
          )}
        </>
      )}
      <label className="field">A note for the host (optional)<input value={note} maxLength={300} placeholder="Food preference, arrival time…" onChange={(e) => setNote(e.target.value)} /></label>
      {err && <p className="inv-err" role="alert">{err}</p>}
      <button className="primary" disabled={busy} onClick={send}>{busy ? 'Sending…' : 'Send reply'}</button>
      {p.replyBy && <p className="small center">Please reply by {p.replyBy}. You can change your reply until then.</p>}
    </div>
  );
}
