'use client';
// Invitations to a mess function: the list, one invitation with its guests and replies, sending on WhatsApp one by
// one from the phone (wa.me), and the guest list as a file for the mess. In-page dialogs and toasts only.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { call, Dialog } from './ui.jsx';
import './invite.css';

const MON = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const dayText = (d) => `${DOW[new Date(`${d}T12:00:00Z`).getUTCDay()]} ${Number(d.slice(8, 10))} ${MON[Number(d.slice(5, 7)) - 1].charAt(0)}${MON[Number(d.slice(5, 7)) - 1].slice(1).toLowerCase()}`;
const waLink = (g) => `https://wa.me/91${g.mobile}?text=${encodeURIComponent(g.wa)}`;
const state = (g) => (g.reply === 'yes' ? 'yes' : g.reply === 'no' ? 'no' : g.sent || !g.mobile ? 'waiting' : 'notsent');

function ReplyChip({ g }) {
  const s = state(g);
  if (s === 'yes') return <span className="bk-chip">Coming · {g.coming}</span>;
  if (s === 'no') return <span className="bk-chip no">Not coming</span>;
  if (s === 'waiting') return <span className="bk-chip wait">No reply</span>;
  return <span className="bk-chip ns">Not sent</span>;
}

export default function Invitations({ say }) {
  const [list, setList] = useState(null);
  const [openId, setOpenId] = useState(null);
  const [editing, setEditing] = useState(null); // {} new, or an invitation
  const load = useCallback(async () => { try { setList(await call('inv.list')); } catch (e) { say(e.message, true); } }, [say]);
  useEffect(() => { load(); }, [load]);

  if (openId) return <Invite id={openId} say={say} back={() => { setOpenId(null); load(); }} list={list} />;
  if (!list) return <p className="bk-none">Loading…</p>;
  const soon = list.invites.filter((x) => !x.over).slice().sort((a, b) => a.starts.localeCompare(b.starts));
  const past = list.invites.filter((x) => x.over).slice().reverse();
  return (
    <section>
      <div className="bk-bar">
        <div><h2>Invitations</h2><p className="bk-none small" style={{ margin: '4px 0 0' }}>{list.organiser ? 'Invite guests to a mess function and see who is coming.' : 'Add your own guests to a mess function.'}</p></div>
        {list.organiser && <button className="primary sm" onClick={() => setEditing({})}>+ New invitation</button>}
      </div>
      {!list.invites.length && <div className="bk-empty"><h2>No invitations yet</h2><p>{list.organiser ? 'Make one for your next dinner or function.' : 'When the mess opens an invitation to officers’ guests, it shows here.'}</p></div>}
      <div className="inv-list">
        {[...soon, ...past].map((x) => (
          <button key={x.id} className={`inv-row${x.over || x.status !== 'open' ? ' past' : ''}`} onClick={() => setOpenId(x.id)}>
            <span className="inv-what">
              <span className="inv-date"><small>{MON[Number(x.day.slice(5, 7)) - 1]}</small>{x.day.slice(8, 10)}</span>
              <span><b>{x.title}</b><span>{[x.when, x.venue, x.replyBy && !x.over ? `Replies by ${x.replyByText}` : ''].filter(Boolean).join(' · ')}</span></span>
            </span>
            <span className="inv-chips">
              {x.status !== 'open' ? <span className="bk-chip no">Cancelled</span> : x.counts.guests === 0 ? <span className="bk-chip ns">No guests yet</span> : (
                <>
                  <span className="bk-chip">{x.counts.yes} coming · {x.counts.people} people</span>
                  {x.counts.no > 0 && <span className="bk-chip no">{x.counts.no} not coming</span>}
                  {x.counts.waiting > 0 && <span className="bk-chip wait">{x.counts.waiting} no reply</span>}
                  {x.counts.notSent > 0 && <span className="bk-chip ns">{x.counts.notSent} not sent</span>}
                </>
              )}
            </span>
          </button>
        ))}
      </div>
      {editing && <InviteForm inv={editing} say={say} close={() => setEditing(null)} done={(id) => { setEditing(null); setOpenId(id); }} />}
    </section>
  );
}

function InviteForm({ inv, say, close, done }) {
  const [f, setF] = useState({
    title: inv.title || '', day: inv.day || '', hm: inv.hm || '19:30', venue: inv.venue || '', dress: inv.dress || '',
    replyBy: inv.replyBy || '', hostLine: inv.hostLine || '', offerRoom: inv.id ? inv.offerRoom : true, officersAdd: !!inv.officersAdd,
  });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  async function save() {
    setBusy(true);
    try { const r = await call('inv.save', { ...f, id: inv.id }); say(inv.id ? 'Invitation saved.' : 'Invitation made. Now add your guests.'); done(r.id); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  }
  return (
    <Dialog title={inv.id ? 'Change invitation' : 'New invitation'} onClose={close}>
      <div className="bk-form plain">
        <label className="field">What is it<input value={f.title} onChange={set('title')} placeholder="Raising Day Dinner" maxLength={120} /></label>
        <div className="bk-grid">
          <label className="field">Date<input type="date" value={f.day} onChange={set('day')} /></label>
          <label className="field">Time (IST)<input type="time" value={f.hm} onChange={set('hm')} /></label>
        </div>
        <label className="field">Where<input value={f.venue} onChange={set('venue')} placeholder="Officers’ Mess lawns" maxLength={120} /></label>
        <label className="field">Dress<input value={f.dress} onChange={set('dress')} placeholder="Mess kit / Lounge suit" maxLength={80} /></label>
        <label className="field">Replies by<input type="date" value={f.replyBy} max={f.day || undefined} onChange={set('replyBy')} /></label>
        <label className="field">A line from the host (optional)<input value={f.hostLine} onChange={set('hostLine')} placeholder="The Commanding Officer and Officers request the pleasure of your company…" maxLength={300} /></label>
        <label className="bk-check"><input type="checkbox" checked={f.offerRoom} onChange={set('offerRoom')} /> Offer a guest room to outstation guests (their ask goes to Approvals)</label>
        <label className="bk-check"><input type="checkbox" checked={f.officersAdd} onChange={set('officersAdd')} /> Officers can add their own guests</label>
        <button className="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : inv.id ? 'Save' : 'Save and add guests'}</button>
      </div>
    </Dialog>
  );
}

function csvOf(inv, guests) {
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const head = ['Guest', 'Mobile', 'Invited', 'Reply', 'Coming', 'Guest room', 'Note', 'Invited by'];
  const rows = guests.map((g) => [g.name, g.mobile, g.people, { yes: 'Coming', no: 'Not coming', waiting: 'No reply', notsent: 'Not sent' }[state(g)], g.reply === 'yes' ? g.coming : '', g.roomIn ? `${g.roomIn} to ${g.roomOut}` : '', g.note, g.addedBy]);
  return '\ufeff' + [[`${inv.title}, ${inv.when}`], [], head, ...rows].map((r) => r.map(q).join(',')).join('\r\n');
}

function Invite({ id, say, back, list }) {
  const [d, setD] = useState(null);
  const [filter, setFilter] = useState('all');
  const [dlg, setDlg] = useState(null); // 'edit' | 'send' | 'paste' | 'copy' | { mark: guest } | { remove: guest }
  const load = useCallback(async () => { try { setD(await call('inv.get', { id })); } catch (e) { say(e.message, true); back(); } }, [id, say, back]);
  useEffect(() => { load(); }, [load]);
  const guests = useMemo(() => (d ? d.guests.filter((g) => filter === 'all' || state(g) === filter) : []), [d, filter]);
  if (!d) return <p className="bk-none">Loading…</p>;
  const { invite: inv, organiser } = d;
  const c = inv.counts;
  const toSend = d.guests.filter((g) => g.mobile && !g.sent && !g.reply);
  const live = inv.status === 'open' && !inv.over;

  async function sent(g) { try { await call('inv.sent', { id: g.id }); load(); } catch (e) { say(e.message, true); } }
  function download() {
    const blob = new Blob([csvOf(inv, d.guests)], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${inv.title.replace(/[^\w -]+/g, '').trim() || 'guests'} ${inv.day}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
  }

  return (
    <section>
      <div className="bk-bar">
        <div><button className="link small" onClick={back}>‹ Invitations</button><h2 style={{ marginTop: 2 }}>{inv.title}</h2>
          <p className="bk-none small" style={{ margin: '4px 0 0' }}>{[inv.when, inv.venue, inv.dress && `Dress: ${inv.dress}`].filter(Boolean).join(' · ')}{inv.status !== 'open' ? ' · Cancelled' : ''}</p></div>
        <div className="bk-nav" style={{ flexWrap: 'wrap' }}>
          {organiser && live && <button className="ghost sm" onClick={() => setDlg('edit')}>Change</button>}
          {organiser && <button className="ghost sm" onClick={download}>Download list</button>}
          {live && toSend.length > 0 && <button className="primary sm" onClick={() => setDlg('send')}>Send the {toSend.length} not sent, one by one</button>}
        </div>
      </div>
      <div className="inv-tiles">
        <div className="inv-tile"><small style={{ color: '#14532D' }}>Coming</small><b>{c.yes}</b> <span>· {c.people} people{c.rooms ? ` · ${c.rooms} want a room` : ''}</span></div>
        <div className="inv-tile"><small>Not coming</small><b>{c.no}</b></div>
        <div className="inv-tile"><small style={{ color: '#6B4E00' }}>No reply yet</small><b>{c.waiting}</b> {inv.replyBy && <span>· by {inv.replyByText}</span>}</div>
        <div className="inv-tile"><small style={{ color: '#1F3A5F' }}>Not sent</small><b>{c.notSent}</b></div>
      </div>
      <div className="inv-cols">
        <div className="inv-guests">
          <div className="inv-filter"><b>Guests · {c.guests}</b>
            <div>{[['all', 'All'], ['waiting', 'No reply'], ['notsent', 'Not sent'], ['yes', 'Coming'], ['no', 'Not coming']].map(([k, l]) => <button key={k} className={filter === k ? 'on' : ''} aria-pressed={filter === k} onClick={() => setFilter(k)}>{l}</button>)}</div>
          </div>
          {!guests.length ? <p className="bk-none" style={{ padding: '6px 12px 14px' }}>{d.guests.length ? 'No guests here.' : 'No guests yet. Add them on the right.'}</p> : (
            <div style={{ overflowX: 'auto' }}>
              <table className="inv-table">
                <thead><tr><th>Guest</th>{organiser && <th>Invited by</th>}<th>Reply</th><th>Room</th><th><span className="sr">Actions</span></th></tr></thead>
                <tbody>
                  {guests.map((g) => (
                    <tr key={g.id}>
                      <td><b>{g.name}</b><small>{g.mobile ? `${g.mobile.slice(0, 5)} ${g.mobile.slice(5)}` : 'No mobile'}{g.people > 1 ? ` · ${g.people} invited` : ''}</small></td>
                      {organiser && <td>{g.addedBy}</td>}
                      <td><ReplyChip g={g} />{g.note && <small>“{g.note}”</small>}{g.markedBy && <small>marked by {g.markedBy}</small>}</td>
                      <td>{g.roomIn ? `${dayText(g.roomIn)} – ${dayText(g.roomOut)}` : '–'}</td>
                      <td className="act">
                        {live && g.mobile && !g.reply && <a className="wa-btn" href={waLink(g)} target="_blank" rel="noreferrer" onClick={() => sent(g)}>{g.sent ? 'Remind' : 'Send on WhatsApp'}</a>}
                        {organiser && (!g.reply || g.markedBy) && <button className="ghost sm" onClick={() => setDlg({ mark: g })}>{g.reply ? 'Change' : 'Mark reply'}</button>}
                        {(organiser || g.addedById) && !g.reply && <button className="ghost sm" aria-label={`Remove ${g.name}`} onClick={() => setDlg({ remove: g })}>×</button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        {d.mayAdd && <AddGuests inv={inv} organiser={organiser} list={list} say={say} reload={load} />}
      </div>
      {dlg === 'edit' && <InviteForm inv={inv} say={say} close={() => setDlg(null)} done={() => { setDlg(null); load(); }} />}
      {dlg === 'send' && <SendOneByOne guests={toSend} sent={sent} close={() => { setDlg(null); load(); }} />}
      {dlg?.mark && <MarkReply g={dlg.mark} say={say} close={() => setDlg(null)} done={() => { setDlg(null); load(); }} />}
      {dlg?.remove && (
        <Dialog title="Take off the list?" onClose={() => setDlg(null)}>
          <p className="bk-none" style={{ margin: 0 }}>{dlg.remove.name} will be taken off this invitation. Their link stops working.</p>
          <div className="bk-btns"><button className="ghost sm" onClick={() => setDlg(null)}>Keep</button>
            <button className="primary sm" onClick={async () => { try { await call('inv.remove', { id: dlg.remove.id }); say('Taken off the list.'); setDlg(null); load(); } catch (e) { say(e.message, true); } }}>Take off</button></div>
        </Dialog>
      )}
      {organiser && live && <p className="bk-none small" style={{ marginTop: 18 }}><button className="link small" onClick={() => setDlg('cancel')}>Cancel this invitation</button></p>}
      {dlg === 'cancel' && (
        <Dialog title="Cancel the invitation?" onClose={() => setDlg(null)}>
          <p className="bk-none" style={{ margin: 0 }}>Guests’ links will say the function is cancelled. The app does not message them: send them a word yourself.</p>
          <div className="bk-btns"><button className="ghost sm" onClick={() => setDlg(null)}>Keep it</button>
            <button className="primary sm" onClick={async () => { try { await call('inv.cancel', { id: inv.id }); say('Invitation cancelled.'); setDlg(null); load(); } catch (e) { say(e.message, true); } }}>Cancel invitation</button></div>
        </Dialog>
      )}
    </section>
  );
}

function AddGuests({ inv, organiser, list, say, reload }) {
  const [f, setF] = useState({ name: '', mobile: '', people: 1 });
  const [mode, setMode] = useState(null); // 'paste' | 'copy'
  const [lines, setLines] = useState('');
  const [from, setFrom] = useState('');
  const [busy, setBusy] = useState(false);
  const others = (list?.invites || []).filter((x) => x.id !== inv.id && x.counts.guests > 0);
  async function run(action, data, after) {
    setBusy(true);
    try {
      const r = await call(action, { inviteId: inv.id, ...data });
      say(r.skipped ? `${r.added} added. ${r.skipped} already on the list.` : `${r.added} added.`);
      after(); reload();
    } catch (e) { say(e.message, true); } finally { setBusy(false); }
  }
  return (
    <div className="inv-side">
      <div className="card-ish">
        <b>Add guests</b>
        <label className="field">Name<input value={f.name} maxLength={160} placeholder="Rank and name" onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
        <label className="field">Mobile (10 digits)<input value={f.mobile} inputMode="tel" placeholder="98XXX XXXXX" onChange={(e) => setF({ ...f, mobile: e.target.value })} /></label>
        <label className="field">People invited<input type="number" min={1} max={20} value={f.people} onChange={(e) => setF({ ...f, people: Number(e.target.value) || 1 })} /></label>
        <button className="primary sm" disabled={busy} onClick={() => run('inv.add', f, () => setF({ name: '', mobile: '', people: 1 }))}>Add guest</button>
        <div className="bk-btns" style={{ flexWrap: 'wrap' }}>
          <button className="ghost sm" onClick={() => setMode('paste')}>Paste a list</button>
          {organiser && others.length > 0 && <button className="ghost sm" onClick={() => setMode('copy')}>Copy from another invitation</button>}
        </div>
      </div>
      <div className="card-ish small" style={{ lineHeight: 1.6 }}>
        <b>The invitation</b>
        <span>{inv.when} IST{inv.venue ? ` · ${inv.venue}` : ''}</span>
        {inv.offerRoom && <span>Guest rooms offered to outstation guests</span>}
        <span className="bk-none">Each guest gets their own link to reply. It is sent from your own WhatsApp.</span>
      </div>
      {mode === 'paste' && (
        <Dialog title="Paste a list" onClose={() => setMode(null)}>
          <p className="bk-none small" style={{ margin: 0 }}>One guest a line: name, mobile, and how many people (if more than one). For example: Col R K Singh (Retd), 98720 11045, 2</p>
          <textarea value={lines} onChange={(e) => setLines(e.target.value)} aria-label="Guests, one a line" />
          <button className="primary" disabled={busy || !lines.trim()} onClick={() => run('inv.add', { lines }, () => { setLines(''); setMode(null); })}>Add these guests</button>
        </Dialog>
      )}
      {mode === 'copy' && (
        <Dialog title="Copy a guest list" onClose={() => setMode(null)}>
          <label className="field">From<select value={from} onChange={(e) => setFrom(e.target.value)} style={{ height: 48, borderRadius: 14, border: '1px solid #D6D9CF', padding: '0 12px', font: 'inherit' }}>
            <option value="">Choose an invitation</option>
            {others.map((x) => <option key={x.id} value={x.id}>{x.title} · {x.when} · {x.counts.guests} guests</option>)}
          </select></label>
          <p className="bk-none small" style={{ margin: 0 }}>Names, mobiles and people are copied. Replies are not. A mobile already on this list is skipped.</p>
          <button className="primary" disabled={busy || !from} onClick={() => run('inv.copy', { fromId: Number(from) }, () => setMode(null))}>Copy guests</button>
        </Dialog>
      )}
    </div>
  );
}

// WhatsApp opens for one guest at a time; when the sender comes back, the next one is ready.
function SendOneByOne({ guests, sent, close }) {
  const [i, setI] = useState(0);
  const g = guests[i];
  if (!g) {
    return (
      <Dialog title="All sent" onClose={close}>
        <p className="bk-none" style={{ margin: 0 }}>Every invitation on the list has been opened in WhatsApp. Replies show here as guests answer.</p>
        <button className="primary" onClick={close}>Done</button>
      </Dialog>
    );
  }
  return (
    <Dialog title={`Send invitations · ${i + 1} of ${guests.length}`} onClose={close}>
      <div className="inv-bar"><span style={{ width: `${(i / guests.length) * 100}%` }} /></div>
      <div><b style={{ fontSize: 18 }}>{g.name}</b><div className="bk-none small">{g.mobile.slice(0, 5)} {g.mobile.slice(5)}{g.people > 1 ? ` · ${g.people} people` : ''}</div></div>
      <div className="wa-preview"><div>{g.wa}</div></div>
      <a className="primary" style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }} href={waLink(g)} target="_blank" rel="noreferrer" onClick={() => { sent(g); setTimeout(() => setI(i + 1), 400); }}>Open WhatsApp to send</a>
      <div className="bk-btns" style={{ justifyContent: 'space-between' }}><button className="ghost sm" onClick={() => setI(i + 1)}>Skip</button><span className="bk-none small">Marked sent when WhatsApp opens</span></div>
    </Dialog>
  );
}

function MarkReply({ g, say, close, done }) {
  const [reply, setReply] = useState(g.reply || 'yes');
  const [coming, setComing] = useState(g.reply === 'yes' ? g.coming : g.people);
  const [busy, setBusy] = useState(false);
  async function save(r = reply) {
    setBusy(true);
    try { await call('inv.mark', { id: g.id, reply: r, coming }); say('Reply marked.'); done(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  }
  return (
    <Dialog title={`Reply from ${g.name}`} onClose={close}>
      <p className="bk-none small" style={{ margin: 0 }}>For a reply that came by phone or in person.</p>
      <div className="inv-two">
        <button className={reply === 'yes' ? 'primary sm' : 'ghost sm'} aria-pressed={reply === 'yes'} onClick={() => setReply('yes')}>Coming</button>
        <button className={reply === 'no' ? 'primary sm' : 'ghost sm'} aria-pressed={reply === 'no'} onClick={() => setReply('no')}>Not coming</button>
      </div>
      {reply === 'yes' && <label className="field">People coming<input type="number" min={1} max={20} value={coming} onChange={(e) => setComing(Number(e.target.value) || 1)} /></label>}
      <button className="primary" disabled={busy} onClick={() => save()}>Save</button>
      {g.reply && <button className="link small" onClick={() => save(null)}>Clear the reply</button>}
    </Dialog>
  );
}
