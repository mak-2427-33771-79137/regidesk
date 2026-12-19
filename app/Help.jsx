'use client';
// The Help button on every signed-in unit screen. A question goes to the help bot first (help articles); then
// "Talk to a person" writes to the Regidesk team: a live chat while someone from the team is online in working
// hours, otherwise a ticket answered here later. Polls only while it is open.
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
  const [cur, setCur] = useState(null); // { thread, msgs }: a question with the team
  const [bot, setBot] = useState(null); // { q, articles }: what the help bot found
  const [art, setArt] = useState(null); // { article, voted }: one help article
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
      if (cur) setCur(await help('send', { id: cur.thread.id, body: draft }));
      else {
        const found = await help('ask', { q: draft }); // the help bot first
        if (found.articles.length) { setBot({ q: draft.trim(), articles: found.articles }); setArt(null); } else setCur(await help('start', { body: draft, page }));
      }
      setDraft(''); setErr('');
    } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const person = async (q) => { // "Talk to a person" with the question already asked
    if (!q) { setBot(null); setArt(null); return; }
    setBusy(true);
    try { setCur(await help('start', { body: q, page })); setBot(null); setArt(null); setErr(''); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const read = async (id) => {
    setBusy(true);
    try { setArt({ ...(await help('article', { id })), voted: false }); setErr(''); } catch (x) { setErr(x.message); }
    setBusy(false);
  };
  const vote = async (yes) => {
    setArt({ ...art, voted: yes ? 'yes' : 'no' });
    try { await help('feedback', { id: art.article.id, yes }); } catch { /* not important */ }
  };
  const solved = async (rating) => {
    setBusy(true);
    try { setCur(await help('solved', { id: cur.thread.id, rating })); if (rating) say?.('Thank you for the rating.'); } catch (e) { setErr(e.message); }
    setBusy(false);
  };
  const back = () => {
    setErr('');
    if (art) { setArt(null); return; } // from an article back to what the bot found, or home
    setCur(null); setBot(null); setDraft(''); loadState();
  };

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
              {(cur || bot || art) && <button className="hp-icon" onClick={back} aria-label="Back">‹</button>}
              <div className="hp-title">
                <b>{t ? (t.ref || 'Live chat') : art ? art.article.cat : 'Regidesk help'}</b>
                <small><span className={`hp-led${st?.live ? ' on' : ''}`} aria-hidden="true" />{st ? `${st.live ? 'Team online' : 'Team offline'} · ${st.hours}` : 'Loading…'}</small>
              </div>
              <button className="hp-icon" onClick={() => setOpen(false)} aria-label="Close help">×</button>
            </header>

            {!cur && !bot && !art && (
              <div className="hp-body">
                <p className="hp-greet">{st?.greeting}</p>
                {st?.popular?.length > 0 && (
                  <div className="hp-list">
                    <span className="hp-label">Popular</span>
                    {st.popular.map((a) => <button key={a.id} className="hp-q hp-art" disabled={busy} onClick={() => read(a.id)}><b>{a.title}</b><span aria-hidden="true">›</span></button>)}
                  </div>
                )}
                {st && !st.live && st.threads.length === 0 && <p className="hp-note">{`The team is offline. Your question is saved as a ticket and answered here, usually within ${st.ticketHours} working hours.`}</p>}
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

            {bot && !art && (
              <div className="hp-body hp-chat">
                <div className="hp-msg unit"><p>{bot.q}</p></div>
                <div className="hp-msg bot"><small>Help bot</small><p>These help articles may answer it:</p></div>
                {bot.articles.map((a) => (
                  <button key={a.id} className="hp-card" disabled={busy} onClick={() => read(a.id)}><b>{a.title}</b><span>{a.snippet}</span></button>
                ))}
                <div className="hp-row">
                  <button className="ghost sm" disabled={busy} onClick={() => { setBot(null); say?.('Glad it helped.'); }}>That solved it</button>
                  <button className="primary sm" disabled={busy} onClick={() => person(bot.q)}>Talk to a person</button>
                </div>
              </div>
            )}

            {art && (
              <article className="hp-body hp-read">
                <h2>{art.article.title}</h2>
                {art.article.body.split(/\n{2,}/).map((para, i) => {
                  const lines = para.split('\n');
                  return lines.every((l) => l.startsWith('- '))
                    ? <ul key={i}>{lines.map((l, j) => <li key={j}>{l.slice(2)}</li>)}</ul>
                    : <p key={i}>{para}</p>;
                })}
                <div className="hp-ask">
                  {art.voted ? <span>{art.voted === 'yes' ? 'Thank you.' : 'Sorry about that. Ask the team below.'}</span> : (
                    <><span>Did this help?</span><div className="hp-row"><button className="ghost sm" onClick={() => vote(true)}>Yes</button><button className="ghost sm" onClick={() => vote(false)}>No</button></div></>
                  )}
                </div>
                <button className="primary sm hp-person" disabled={busy} onClick={() => person(bot?.q)}>{bot ? 'Still stuck? Talk to a person' : 'Still stuck? Ask the team'}</button>
              </article>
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
            {!art && <form className="hp-compose" onSubmit={send}>
              <label htmlFor="hp-text" className="hp-sr">{cur ? 'Your message' : 'Your question'}</label>
              <textarea id="hp-text" rows={2} value={draft} maxLength={2000} onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send(e); }}
                placeholder={cur ? (t.status === 'solved' ? 'Write again to open it' : 'Write a message') : bot ? 'Ask something else' : 'Type your question'} />
              <button className="primary" disabled={busy || !draft.trim()} aria-label="Send">{busy ? '…' : 'Send'}</button>
            </form>}
          </section>
        </div>
      )}
    </>
  );
}
