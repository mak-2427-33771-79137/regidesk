'use client';
// Platform admin › Support: the team's inbox for help chats and tickets from every unit, and its settings.
// Polls only while this tab is open: the list every 10 s (which also keeps you "online"), the open one every 5 s.
import { useCallback, useEffect, useRef, useState } from 'react';
import '../help.css';

async function call(action, data = {}) {
  const r = await fetch('/api/admin', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action, ...data }) });
  const j = await r.json().catch(() => ({}));
  if (r.status === 401) { window.location.replace('/admin'); throw new Error(j.error); }
  if (!r.ok) throw new Error(j.error || 'Something went wrong. Please try again.');
  return j;
}

const when = (iso) => (iso ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '');
const visible = () => document.visibilityState === 'visible';
const FILTERS = [['needs', 'Needs reply'], ['chats', 'Live chats'], ['tickets', 'Tickets'], ['mine', 'Assigned to me'], ['waiting', 'Waiting on unit'], ['solved', 'Solved']];
const STATUS = { open: ['Needs reply', 'pending'], pending: ['Waiting on unit', 'setup'], solved: ['Solved', 'live'] };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export default function Support({ me, say, onCounts }) {
  const [view, setView] = useState('inbox');
  return (
    <section>
      <div className="sp-top">
        <div className="ad-seg" role="tablist">
          <button role="tab" aria-selected={view === 'inbox'} className={view === 'inbox' ? 'on' : ''} onClick={() => setView('inbox')}>Inbox</button>
          <button role="tab" aria-selected={view === 'settings'} className={view === 'settings' ? 'on' : ''} onClick={() => setView('settings')}>Settings</button>
        </div>
      </div>
      {view === 'inbox' ? <Inbox me={me} say={say} onCounts={onCounts} /> : <SupportSettings say={say} />}
    </section>
  );
}

function Inbox({ me, say, onCounts }) {
  const [filter, setFilter] = useState('needs');
  const [list, setList] = useState(null);
  const [cur, setCur] = useState(null);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState('');
  const [note, setNote] = useState(false);
  const [wa, setWa] = useState(null); // after replying to a ticket: a WhatsApp link to tell the person
  const box = useRef(null);
  const conv = useRef(null);

  const load = useCallback(async (f = filter) => {
    try { const r = await call('sup.list', { filter: f }); setList(r); onCounts?.(r.counts); } catch (e) { say(e.message, true); }
  }, [filter, say, onCounts]);
  useEffect(() => { load(filter); }, [filter, load]);
  useEffect(() => {
    const id = setInterval(() => { if (visible()) load(); }, 10000);
    return () => clearInterval(id);
  }, [load]);
  useEffect(() => {
    if (!cur) return undefined;
    const id = setInterval(async () => { if (!visible()) return; try { setCur(await call('sup.get', { id: cur.thread.id })); } catch { /* next time */ } }, 5000);
    return () => clearInterval(id);
  }, [cur]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [cur?.msgs.length]);

  const open = async (id) => {
    setBusy(true); setWa(null); setDraft('');
    try {
      setCur(await call('sup.get', { id }));
      if (window.innerWidth <= 760) requestAnimationFrame(() => conv.current?.scrollIntoView({ block: 'start' })); // on a phone the conversation is below the list
    } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  const act = async (action, data, ok) => {
    setBusy(true);
    try { const r = await call(action, { id: cur.thread.id, ...data }); setCur(r); if (ok) say(ok); load(); return r; } catch (e) { say(e.message, true); }
    finally { setBusy(false); }
    return null;
  };
  const send = async (e) => {
    e.preventDefault();
    if (!draft.trim()) return;
    const r = await act('sup.reply', { body: draft, note }, note ? 'Note saved. Only the team sees it.' : null);
    if (!r) return;
    setDraft('');
    if (!note && r.thread.mobile && (r.thread.channel === 'ticket' || !list?.live)) {
      const text = `Regidesk team: we replied to your question${r.thread.ref ? ` ${r.thread.ref}` : ''}. Open Help in Regidesk to read it${r.unit?.address ? `: ${r.unit.address}` : '.'}`;
      setWa(`https://wa.me/91${r.thread.mobile}?text=${encodeURIComponent(text)}`);
    }
  };
  const online = async () => {
    setBusy(true);
    try { const r = await call('sup.online', { online: !list?.me.online }); setList({ ...list, me: r.me, live: r.live }); say(r.me.online ? 'You are online. New questions in working hours come as live chats.' : 'You are away. New questions become tickets unless someone else is online.'); } catch (e) { say(e.message, true); }
    setBusy(false);
  };

  const c = list?.counts || {};
  const n = { needs: c.needs, chats: c.chats, tickets: c.tickets, waiting: c.waiting };
  const t = cur?.thread;
  return (
    <>
      <div className="sp-top">
        <div className="ad-seg" role="tablist" aria-label="Show">
          {FILTERS.map(([k, label]) => (
            <button key={k} role="tab" aria-selected={filter === k} className={filter === k ? 'on' : ''} onClick={() => setFilter(k)}>{label}{n[k] ? <b>{n[k]}</b> : null}</button>
          ))}
        </div>
        <button className="sp-online" disabled={busy || !list} onClick={online}>
          <span className={`hp-led${list?.me.online ? ' on' : ''}`} aria-hidden="true" />
          {list?.me.online ? 'I’m online for live chat' : 'I’m away: new questions become tickets'}
        </button>
      </div>
      <div className="sp-grid">
        <div className="sp-list">
          {!list && <p className="muted">Loading…</p>}
          {list && !list.threads.length && <div className="sp-empty">Nothing here.</div>}
          {list?.threads.map((x) => (
            <button key={x.id} className={`sp-item${cur?.thread.id === x.id ? ' on' : ''}${x.unread ? ' unread' : ''}`} disabled={busy} onClick={() => open(x.id)}>
              <span className="sp-item-top"><b>{x.name}</b><span className={`ad-chip ${x.channel === 'chat' ? 'live' : 'pending'}`}>{x.ref || 'Live chat'}</span></span>
              <small>{x.unit}</small>
              <span className="sp-sub">{x.subject}</span>
              <small>{when(x.at)} · {x.lastFrom === 'team' ? 'team replied' : 'unit wrote'}</small>
            </button>
          ))}
        </div>

        {!cur ? <div className="sp-conv"><div className="sp-empty">Choose a conversation on the left.</div></div> : (
          <div className="sp-conv" ref={conv}>
            <div className="sp-conv-head">
              <div><b>{t.ref ? `${t.ref} · ` : 'Live chat · '}{t.subject}</b><small>{cur.unit?.name || 'Visitor'} · started {when(t.createdAt)} · <span className={`ad-chip ${STATUS[t.status][1]}`}>{STATUS[t.status][0]}</span>{t.rating ? ` · rated ${t.rating}/5` : ''}</small></div>
              <div className="sp-acts">
                <label className="muted">Assigned to{' '}
                  <select value={t.assignee || ''} disabled={busy} onChange={(e) => act('sup.assign', { to: e.target.value || null }, 'Assigned.')}>
                    <option value="">Nobody</option>
                    {cur.admins.map((a) => <option key={a.id} value={a.id}>{a.id === me.id ? `Me (${a.name})` : a.name}</option>)}
                  </select>
                </label>
                {t.channel === 'chat' && t.status !== 'solved' && <button className="ghost sm" disabled={busy} onClick={() => act('sup.ticket', {}, 'It is a ticket now.')}>Make it a ticket</button>}
                {t.status !== 'solved' && <button className="primary sm" disabled={busy} onClick={() => act('sup.solve', {}, 'Marked as solved.')}>Solved</button>}
              </div>
            </div>
            <div className="sp-msgs" aria-live="polite" ref={box}>
              {cur.msgs.map((m) => (
                <div key={m.id} className={`hp-msg ${m.who}`}>
                  {m.who !== 'system' && <small>{m.who === 'note' ? `Private note · ${m.author}` : m.author}</small>}
                  <p>{m.body}</p>
                  <time>{when(m.at)}</time>
                </div>
              ))}
            </div>
            <form className={`sp-reply${note ? ' note' : ''}`} onSubmit={send}>
              <div className="ad-seg" role="tablist" aria-label="Write">
                <button type="button" role="tab" aria-selected={!note} className={!note ? 'on' : ''} onClick={() => setNote(false)}>Reply to unit</button>
                <button type="button" role="tab" aria-selected={note} className={note ? 'on' : ''} onClick={() => setNote(true)}>Private note</button>
              </div>
              <label htmlFor="sp-text" className="hp-sr">Message</label>
              <textarea id="sp-text" value={draft} maxLength={2000} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); }}
                placeholder={note ? 'Only the Regidesk team sees notes' : `Write to ${t.name} (they see this)`} />
              <div className="sp-reply-row">
                {wa ? <a className="ghost sm" href={wa} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center' }}>Tell them on WhatsApp</a> : <span className="muted" style={{ fontSize: 13 }}>Ctrl + Enter sends</span>}
                <button className="primary sm" disabled={busy || !draft.trim()}>{busy ? 'Sending…' : note ? 'Save note' : 'Send'}</button>
              </div>
            </form>
          </div>
        )}

        {cur && (
          <aside className="sp-side">
            <div className="ad-card">
              <b>Who is asking</b>
              <span>{t.name}</span>
              {t.role && <small>{t.role}</small>}
              {t.mobile && <a href={`tel:+91${t.mobile}`}>+91 {t.mobile.replace(/(\d{5})(\d{5})/, '$1 $2')}</a>}
              {t.page && <small>Was on: {t.page}</small>}
            </div>
            {cur.unit && (
              <div className="ad-card">
                <b>Unit</b>
                <span>{cur.unit.name}</span>
                {cur.unit.address && <a href={cur.unit.address} target="_blank" rel="noreferrer">{cur.unit.address.replace('https://', '')}</a>}
                {cur.earlier.length > 0 && <small>Earlier: {cur.earlier.map((e) => `${e.ref || 'chat'} (${STATUS[e.status][0].toLowerCase()})`).join(', ')}</small>}
              </div>
            )}
          </aside>
        )}
      </div>
    </>
  );
}

function SupportSettings({ say }) {
  const [s, setS] = useState(null);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call('sup.settings').then((r) => { setS(r); setF(r); }).catch((e) => say(e.message, true));
  }, [say]);
  if (!f) return <p className="muted">Loading…</p>;
  const save = async (data, ok) => {
    setBusy(true);
    try { const r = await call('sup.settings.save', data); setS(r); setF(r); say(ok); } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  const day = (d) => setF({ ...f, days: f.days.includes(d) ? f.days.filter((x) => x !== d) : [...f.days, d].sort() });
  const changed = ['from', 'to', 'ticketHours', 'greeting', 'offline'].some((key) => String(f[key]) !== String(s[key])) || f.days.join() !== s.days.join();
  return (
    <section className="ad-settings">
      <div className="ad-card">
        <h3>Live chat</h3>
        <label className="ad-switch">
          <input type="checkbox" checked={f.chatOn} disabled={busy} onChange={(e) => save({ chatOn: e.target.checked }, e.target.checked ? 'Live chat is on when someone is online.' : 'Live chat is off. Every question becomes a ticket.')} />
          <span className="ad-knob" aria-hidden="true" />
          <span><b>Live chat when someone from the team is online</b><small>Now: {s.online.length ? `${s.online.map((a) => a.name).join(', ')} online` : 'nobody online'} · {s.hoursText}</small></span>
        </label>
      </div>
      <form className="ad-card" onSubmit={(e) => { e.preventDefault(); save({ from: f.from, to: f.to, days: f.days, ticketHours: f.ticketHours, greeting: f.greeting, offline: f.offline }, 'Support settings saved.'); }}>
        <h3>Working hours (IST)</h3>
        <div className="ad-line">
          <label className="field"><span>From</span><input type="time" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} required /></label>
          <label className="field"><span>To</span><input type="time" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} required /></label>
          <label className="field"><span>Answer tickets within (working hours)</span><input type="number" min={1} max={72} value={f.ticketHours} onChange={(e) => setF({ ...f, ticketHours: e.target.value })} required /></label>
        </div>
        <div className="sp-days" role="group" aria-label="Working days">
          {[1, 2, 3, 4, 5, 6, 0].map((d) => <button type="button" key={d} aria-pressed={f.days.includes(d)} className={f.days.includes(d) ? 'on' : ''} onClick={() => day(d)}>{DAYS[d]}</button>)}
        </div>
        <label className="field"><span>Greeting in Help</span><textarea rows={2} maxLength={300} value={f.greeting} onChange={(e) => setF({ ...f, greeting: e.target.value })} /></label>
        <label className="field"><span>Message when the team is offline</span><textarea rows={3} maxLength={300} value={f.offline} onChange={(e) => setF({ ...f, offline: e.target.value })} /></label>
        <div><button className="primary sm" disabled={busy || !changed}>{busy ? 'Saving…' : 'Save'}</button></div>
      </form>
    </section>
  );
}
