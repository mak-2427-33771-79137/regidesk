'use client';
// The Help button on every signed-in unit screen: write to the Regidesk team. A live chat while someone from
// the team is online in working hours, otherwise a ticket answered here later. Polls only while it is open.
import { useCallback, useEffect, useRef, useState } from 'react';
import { call } from './ui.jsx';
import './help.css';

const help = (action, data) => call(action, data, '/api/help');
const when = (iso) => (iso ? new Intl.DateTimeFormat('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) : '');
const CHIP = { open: ['With the team', 'wait'], pending: ['Team replied', 'reply'], solved: ['Solved', 'done'] };
const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible';

export default function Help({ page = '', say }) {
  const [open, setOpen] = useState(false);
  const [st, setSt] = useState(null); // { live, hours, greeting, offline, threads, unread }
  const [cur, setCur] = useState(null); // { thread, msgs }
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const box = useRef(null);

  const loadState = useCallback(async () => {
    try { setSt(await help('state')); setErr(''); } catch (e) { setErr(e.message); }
  }, []);
  useEffect(() => { loadState(); }, [loadState]); // once, for the red dot

  // while open: the question on screen every 5 s, the list every 30 s
  useEffect(() => {
    if (!open) return undefined;
    const id = setInterval(async () => {
      if (!visible()) return;
      if (cur) { try { setCur(await help('thread', { id: cur.thread.id })); } catch { /* next time */ } } else loadState();
    }, cur ? 5000 : 30000);
    return () => clearInterval(id);
  }, [open, cur, loadState]);
  useEffect(() => { if (box.current) box.current.scrollTop = box.current.scrollHeight; }, [cur?.msgs.length]);
  useEffect(() => {
    if (!open) return undefined;
    const esc = (e) => e.key === 'Escape' && setOpen(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [open]);

  const show = async (id) => {
    setBusy(true);
    try { setCur(await help('thread', { id })); setErr(''); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const send = async (e) => {
    e.preventDefault();
    if (!draft.trim() || busy) return;
    setBusy(true);
    try {
      const r = cur ? await help('send', { id: cur.thread.id, body: draft }) : await help('start', { body: draft, page });
      setCur(r); setDraft(''); setErr('');
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const solved = async (rating) => {
    setBusy(true);
    try { setCur(await help('solved', { id: cur.thread.id, rating })); if (rating) say?.('Thank you for the rating.'); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const back = () => { setCur(null); setDraft(''); setErr(''); loadState(); };

  const t = cur?.thread;
  const teamSaid = cur?.msgs.some((m) => m.who === 'team');
  return (
    <>
      <button className="hp-fab" onClick={() => { setOpen(true); loadState(); }} aria-label={st?.unread ? `Help, ${st.unread} new replies` : 'Help'}>
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg>
        Help{st?.unread ? <span className="hp-dot" aria-hidden="true" /> : null}
      </button>
      {open && (
        <div className="hp-veil" onClick={() => setOpen(false)}>
          <section className="hp-sheet" role="dialog" aria-modal="true" aria-label="Regidesk help" onClick={(e) => e.stopPropagation()}>
            <header className="hp-head">
              {cur && <button className="hp-icon" onClick={back} aria-label="Back to my questions">‹</button>}
              <div className="hp-title">
                <b>{t ? (t.ref || 'Live chat') : 'Regidesk help'}</b>
                <small><span className={`hp-led${st?.live ? ' on' : ''}`} aria-hidden="true" />{st ? `${st.live ? 'Team online' : 'Team offline'} · ${st.hours}` : 'Loading…'}</small>
              </div>
              <button className="hp-icon" onClick={() => setOpen(false)} aria-label="Close help">×</button>
            </header>

            {!cur && (
              <div className="hp-body">
                <p className="hp-greet">{st?.greeting}</p>
                {st && !st.live && <p className="hp-note">{`The team is offline. Your question is saved as a ticket and answered here, usually within ${st.ticketHours} working hours.`}</p>}
                {st?.threads.length > 0 && (
                  <div className="hp-list">
                    <span className="hp-label">My questions</span>
                    {st.threads.map((q) => (
                      <button key={q.id} className="hp-q" disabled={busy} onClick={() => show(q.id)}>
                        <span className="hp-q-top"><b>{q.subject}</b><span className={`hp-chip ${CHIP[q.status][1]}`}>{CHIP[q.status][0]}</span></span>
                        <small>{[q.ref, when(q.at)].filter(Boolean).join(' · ')}{q.unread && <span className="hp-new"> · New reply</span>}</small>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {cur && (
              <div className="hp-body hp-chat" aria-live="polite" ref={box}>
                {cur.msgs.map((m) => (
                  <div key={m.id} className={`hp-msg ${m.who}`}>
                    {m.who === 'team' && <small>{m.author} · Regidesk team</small>}
                    <p>{m.body}</p>
                    <time>{when(m.at)}</time>
                  </div>
                ))}
                {t.status !== 'solved' && teamSaid && (
                  <div className="hp-ask"><span>Did this solve it?</span><button className="primary sm" disabled={busy} onClick={() => solved(0)}>Yes, solved</button></div>
                )}
                {t.status === 'solved' && !t.rated && (
                  <div className="hp-ask"><span>How was the help?</span>
                    <div className="hp-stars">{[1, 2, 3, 4, 5].map((n) => <button key={n} disabled={busy} onClick={() => solved(n)} aria-label={`${n} out of 5`}>★</button>)}</div>
                  </div>
                )}
              </div>
            )}

            {err && <p className="banner bad hp-err">{err}</p>}
            <form className="hp-compose" onSubmit={send}>
              <label htmlFor="hp-text" className="hp-sr">{cur ? 'Your message' : 'Your question'}</label>
              <textarea id="hp-text" rows={2} value={draft} maxLength={2000} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); }}
                placeholder={cur ? (t.status === 'solved' ? 'Write again to open it' : 'Write a message') : 'Type your question'} />
              <button className="primary" disabled={busy || !draft.trim()} aria-label="Send">{busy ? '…' : 'Send'}</button>
            </form>
          </section>
        </div>
      )}
    </>
  );
}
