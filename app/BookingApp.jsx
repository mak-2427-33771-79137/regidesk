'use client';
// The signed-in booking screen: calendar, book a room, approvals, my bookings and (CO, 2IC, Super Admin) rooms.
// In-page dialogs and toasts only: no alert(), confirm() or prompt().
import { useCallback, useEffect, useMemo, useState } from 'react';
import { call, Dialog, GoogleMark } from './ui.jsx';
import Invitations from './Invitations.jsx';
import Help from './Help.jsx';
import MessBills, { MessRates, GuestBillDialog, MyMessBills } from './MessBills.jsx';
import './booking.css';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
const short = (day) => `${day.slice(8, 10)} ${MON[Number(day.slice(5, 7)) - 1]}`;
const dow = (day) => DOW[new Date(`${day}T12:00:00Z`).getUTCDay()];
const IST = 5.5 * 3600e3;
/** Position in days from `from` (IST midnight) of an ISO time. */
const dayPos = (iso, from) => (Date.parse(iso) + IST - Date.parse(`${from}T00:00:00Z`)) / 86400e3;
const DAYS = 14;

async function signOut() {
  await fetch('/api/auth', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'logout' }) });
  window.location.replace('/login');
}

// what happened to the WhatsApp to the guest, after an action
const WA_SAY = { sent: 'The guest has the confirmation on WhatsApp.', scheduled: 'The guest gets the confirmation on WhatsApp shortly.', failed: 'The WhatsApp to the guest did not go: see the booking.', off: '', 'no number': '', held: '', stopped: 'The WhatsApp to the guest was stopped before it went.' };
const waSay = (base, wa) => [base, WA_SAY[wa]].filter(Boolean).join(' ');
const STATUS = { confirmed: 'Confirmed', requested: 'Waiting', rejected: 'Not approved', cancelled: 'Cancelled' };
const Chip = ({ s }) => <span className={`bk-chip ${s}`}>{STATUS[s] || s}</span>;

export default function BookingApp({ initial, unitName, user, account }) {
  const [d, setD] = useState(initial);
  const [tab, setTab] = useState(() => {
    const mm = initial.modules;
    if (initial.can.rooms) return initial.can.mess ? 'today' : 'cal';
    return initial.can.bands ? 'bands' : initial.can.bills ? 'bills' : initial.can.settings ? 'settings' : initial.can.myBills ? 'mybills' : initial.can.invites ? 'invites' : 'none';
  });
  const [toast, setToast] = useState(null);
  const [open, setOpen] = useState(null); // a booking shown in the dialog
  const say = useCallback((t, bad = false) => { setToast({ t, bad, at: Date.now() }); }, []);
  const [me, setMe] = useState(false); // My account dialog
  useEffect(() => { // back from linking Google
    if (window.location.hash === '#google-linked') { history.replaceState(null, '', '/'); say('Google is linked. Next time, tap Continue with Google.'); setMe(true); }
  }, [say]);
  useEffect(() => { if (!toast) return undefined; const id = setTimeout(() => setToast(null), 4200); return () => clearTimeout(id); }, [toast]);

  const reload = useCallback(async (from = d.from) => {
    try { setD(await call('data', { from, to: addDays(from, DAYS - 1) })); } catch (e) { say(e.message, true); }
  }, [d.from, say]);

  const m = d.modules;
  const roomsOn = d.can.rooms;
  const staff = d.can.staff;
  const bandsAllowed = m.jazz.allowed || m.pipe.allowed;
  // a module the platform has not allowed shows greyed out; one the unit turned off is not shown
  const tabs = [
    roomsOn && d.can.mess && ['today', 'Today'],
    roomsOn && ['cal', 'Calendar'],
    roomsOn && d.can.book && ['book', 'Book a room'],
    roomsOn && d.can.approve && ['approve', `Approvals${d.pending.length ? ` · ${d.pending.length}` : ''}`],
    roomsOn && ['mine', 'My bookings'],
    d.can.invites && ['invites', 'Invitations'],
    d.can.bills && ['bills', 'Mess bills'],
    d.can.myBills && ['mybills', 'My mess bills'],
    !m.rooms.allowed && !staff && ['x-rooms', 'Guest rooms', true],
    d.can.bands && ['bands', 'Bands'],
    !bandsAllowed && ['x-bands', 'Bands', true],
    d.can.command && ['people', `People${d.asking ? ` · ${d.asking}` : ''}`],
    roomsOn && d.can.command && ['rooms', 'Rooms'],
    d.can.approve && ['log', 'History'],
    d.can.settings && ['settings', 'Settings'],
  ].filter(Boolean);

  return (
    <div className="bk">
      <header className="bk-top">
        <div className="bk-id"><span className="bk-unit">{unitName}</span><span className="bk-who">{user}</span>
          <button className="link bk-out" onClick={() => setMe(true)}>My account</button>
          <button className="link bk-out" onClick={signOut}>Sign out</button></div>
        <nav className="bk-tabs" role="tablist">
          {tabs.map(([k, label, off]) => (off
            ? <button key={k} role="tab" className="bk-off" aria-disabled="true" title="Not available for your unit" onClick={() => say(`${label} is not available for your unit yet.`)}>{label}</button>
            : <button key={k} role="tab" aria-selected={tab === k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{label}</button>))}
        </nav>
      </header>
      {me && account && <MyAccount account={account} onClose={() => setMe(false)} say={say} />}
      <main className="bk-main">
        {tab === 'today' && <Today d={d} unitName={unitName} say={say} reload={reload} onOpen={setOpen} />}
        {tab === 'cal' && <Calendar d={d} reload={reload} onOpen={setOpen} goBook={() => setTab('book')} />}
        {tab === 'book' && <Book d={d} say={say} done={async () => { await reload(); setTab(d.can.command ? 'cal' : 'mine'); }} />}
        {tab === 'approve' && <Approvals d={d} say={say} reload={reload} />}
        {tab === 'mine' && <List items={d.mine} empty="You have not asked for a room in the last month." onOpen={setOpen} />}
        {tab === 'people' && <People say={say} reload={reload} />}
        {tab === 'rooms' && <Rooms d={d} say={say} reload={reload} />}
        {tab === 'bands' && <Bands d={d} say={say} />}
        {tab === 'invites' && <Invitations say={say} />}
        {tab === 'bills' && <MessBills d={d} unitName={unitName} say={say} />}
        {tab === 'mybills' && <MyMessBills say={say} />}
        {tab === 'settings' && <UnitSettings d={d} say={say} reload={reload} />}
        {tab === 'none' && <div className="bk-empty"><h2>Nothing here yet</h2><p>Your unit has not turned on Guest rooms or Bands.</p></div>}
        {tab === 'log' && <History say={say} reload={reload} />}
      </main>
      {open && <BookingDialog b={open} d={d} say={say} close={() => setOpen(null)} reload={reload} />}
      <Help page={String((tabs.find((x) => x[0] === tab) || [])[1] || '').split(' · ')[0]} say={say} />
      {toast && <div key={toast.at} className={`bk-toast${toast.bad ? ' bad' : ''}`} role="status">{toast.t}</div>}
    </div>
  );
}

// ---------------------------------------------------------------- calendar
function Calendar({ d, reload, onOpen, goBook }) {
  const days = useMemo(() => Array.from({ length: DAYS }, (_, i) => addDays(d.from, i)), [d.from]);
  const any = d.bookings.filter((b) => !b.roomId);
  if (!d.rooms.length) {
    return <div className="bk-empty"><h2>No rooms yet</h2><p>{d.can.command ? 'Add your guest rooms under Rooms to start booking.' : 'Your CO or Super Admin has not added the guest rooms yet.'}</p></div>;
  }
  return (
    <section>
      <div className="bk-bar">
        <h2>{short(d.from)} – {short(addDays(d.from, DAYS - 1))}</h2>
        <div className="bk-nav">
          <button className="ghost sm" onClick={() => reload(addDays(d.from, -7))} aria-label="Earlier week">‹</button>
          <button className="ghost sm" onClick={() => reload(addDays(d.today, -1))}>Today</button>
          <button className="ghost sm" onClick={() => reload(addDays(d.from, 7))} aria-label="Later week">›</button>
          {d.can.book && <button className="primary sm" onClick={goBook}>Book a room</button>}
        </div>
      </div>
      <div className="bk-cal" style={{ '--days': DAYS }}>
        <div className="bk-row bk-head">
          <div className="bk-room" />
          {days.map((day) => <div key={day} className={`bk-day${day === d.today ? ' today' : ''}`}><b>{dow(day)}</b>{day.slice(8, 10)}</div>)}
        </div>
        {d.rooms.filter((r) => r.active).map((r) => (
          <div key={r.id} className="bk-row">
            <div className="bk-room"><b>{r.name}</b>{r.reserve && <small>Reserve</small>}</div>
            <div className="bk-lane">
              {days.map((day) => <span key={day} className={day === d.today ? 'today' : ''} />)}
              {d.bookings.filter((b) => b.roomId === r.id && dayPos(b.start, d.from) < DAYS && dayPos(b.end, d.from) > 0).map((b) => {
                const a = Math.max(0, dayPos(b.start, d.from)); const z = Math.min(DAYS, dayPos(b.end, d.from));
                return (
                  <button key={b.id} className={`bk-stay ${b.status} ${b.kind}${b.overlap ? ' overlap' : ''}`} style={{ left: `${(a / DAYS) * 100}%`, width: `${((z - a) / DAYS) * 100}%` }} onClick={() => onOpen(b)} title={`${b.who} · ${b.span}`}>
                    {b.kind === 'block' ? `Blocked: ${b.name}` : b.who}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
      </div>
      {any.length > 0 && <><h3 className="bk-sub">Requests for any room</h3><List items={any} onOpen={onOpen} /></>}
      <p className="bk-key"><i className="k confirmed" /> Confirmed <i className="k requested" /> Waiting for approval <i className="k block" /> Blocked</p>
    </section>
  );
}

function List({ items, empty, onOpen }) {
  if (!items.length) return <p className="bk-none">{empty}</p>;
  return (
    <ul className="bk-list">
      {items.map((b) => (
        <li key={b.id}><button onClick={() => onOpen(b)}>
          <span><b>{b.who}</b>{b.unit && ` · ${b.unit}`}<small>{b.room || 'Any room'} · {b.span}</small></span><Chip s={b.status} />
        </button></li>
      ))}
    </ul>
  );
}

function BookingDialog({ b, d, say, close, reload }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState(null); // null | 'move' | 'edit'
  const live = ['requested', 'confirmed'].includes(b.status);
  if (mode === 'move') return <MoveDialog b={b} say={say} close={close} reload={reload} />;
  if (mode === 'edit') return <EditDialog b={b} say={say} close={close} reload={reload} />;
  const own = b.askedById && d.mine.some((m) => m.id === b.id);
  const mayCancel = (b.status === 'requested' && own) || (['requested', 'confirmed'].includes(b.status) && d.can.cancel);
  const needReason = b.status === 'confirmed';
  const sendNow = async () => {
    setBusy(true);
    try { await call('wa.send', { id: b.id }); say('Confirmation sent to the guest on WhatsApp.'); close(); reload(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const go = async () => {
    setBusy(true);
    try { const r = await call('cancel', { id: b.id, reason }); say(r.wa === 'sent' ? 'Booking cancelled. The guest is told on WhatsApp.' : waSay('Booking cancelled.', r.wa)); close(); reload(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={b.kind === 'block' ? `Blocked: ${b.name}` : b.who} onClose={close}>
      <dl className="bk-dl">
        <dt>Status</dt><dd><Chip s={b.status} /></dd>
        <dt>Room</dt><dd>{b.room || 'Any room'}</dd>
        <dt>Stay</dt><dd>{b.span}{!b.inKnown || !b.outKnown ? ' (times not given)' : ''}</dd>
        {b.unit && <><dt>Unit</dt><dd>{b.unit}</dd></>}
        <dt>Guests</dt><dd>{b.guests}</dd>
        {b.mobile && <><dt>Mobile</dt><dd><a href={`tel:+91${b.mobile}`}>{b.mobile.slice(0, 5)} {b.mobile.slice(5)}</a></dd></>}
        {b.special && <><dt>Notes</dt><dd>{b.special}</dd></>}
        <dt>Asked by</dt><dd>{b.askedBy || '–'}</dd>
        {b.decidedBy && <><dt>{b.status === 'rejected' ? 'Declined by' : 'Decided by'}</dt><dd>{b.decidedBy}</dd></>}
        {b.reason && <><dt>Reason</dt><dd>{b.reason}</dd></>}
        {b.arrived && <><dt>Arrived</dt><dd>{hh(b.arrived)} on {short(istD(b.arrived))}{b.arrivedBy ? ` · ${b.arrivedBy}` : ''}</dd></>}
        {b.departed && <><dt>Left</dt><dd>{hh(b.departed)}{b.departedBy ? ` · ${b.departedBy}` : ''}</dd></>}
        {b.bill && <><dt>Bill</dt><dd>{rupees(b.bill.amount)} · {b.bill.status === 'paid' ? `paid (${b.bill.mode})` : 'not paid'}</dd></>}
        {b.changedBy && <><dt>Last change</dt><dd>{b.changedWhat} by {b.changedBy}</dd></>}
        {b.overlap && <><dt>Overlap</dt><dd className="bk-warn">{b.overlap}</dd></>}
        {b.wa && <><dt>WhatsApp</dt><dd><WaLine wa={b.wa} /></dd></>}
      </dl>
      {b.wa && b.mobile && b.wa.status !== 'sending' && (d.can.approve || d.can.mess) && (
        <div className="bk-row-btns"><button className="ghost sm" disabled={busy} onClick={sendNow}>{['sent', 'delivered', 'read'].includes(b.wa.status) ? 'Send the confirmation again' : 'Send the confirmation now'}</button></div>
      )}
      {d.can.approve && live && (
        <div className="bk-row-btns">
          {b.status === 'confirmed' && b.kind === 'guest' && <button className="ghost sm" onClick={() => setMode('move')}>Move to another room</button>}
          <button className="ghost sm" onClick={() => setMode('edit')}>Change dates or details</button>
        </div>
      )}
      {mayCancel && (
        <div className="bk-actions">
          {needReason && <label className="field">Reason for cancelling<input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="The officer who asked sees this" /></label>}
          <button className="ghost danger" disabled={busy || (needReason && !reason.trim())} onClick={go}>{busy ? 'Cancelling…' : b.status === 'requested' ? 'Withdraw request' : 'Cancel booking'}</button>
        </div>
      )}
    </Dialog>
  );
}

function MoveDialog({ b, say, close, reload }) {
  const [fits, setFits] = useState(null);
  const [roomId, setRoomId] = useState(null);
  const [clash, setClash] = useState(null); // a time clash the approver may choose to go ahead with
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    call('fit', { inDay: b.startDay, inHm: b.inHm, outDay: b.endDay, outHm: b.outHm, exceptId: b.id })
      .then((r) => setFits(r.rooms.filter((x) => x.roomId !== b.roomId))).catch((e) => say(e.message, true));
  }, [b, say]);
  const go = async (overTime = false) => {
    setBusy(true);
    try {
      const r = await call('move', { id: b.id, roomId, overTime });
      say(r.overlap ? 'Moved. The room is marked as overlapping until it is sorted.' : 'Moved.'); close(); reload();
    } catch (e) {
      if (/time clash/.test(e.message)) setClash(e.message); else say(e.message, true);
    } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Move ${b.who}`} onClose={close}>
      <p className="muted">Now in {b.room} · {b.span}</p>
      {fits ? (
        <div className="bk-fits" role="radiogroup" aria-label="Move to">
          {fits.map((r) => (
            <label key={r.roomId} className={`bk-fit ${r.state}${roomId === r.roomId ? ' on' : ''}`}>
              <input type="radio" name="room" checked={roomId === r.roomId} onChange={() => { setRoomId(r.roomId); setClash(null); }} />
              <span><b>{r.room}{r.reserve ? ' (Reserve)' : ''}</b><small>{r.why}</small></span>
              <em>{r.state === 'free' ? 'Free' : r.state === 'tight' ? 'Tight' : 'Taken'}</em>
            </label>
          ))}
        </div>
      ) : <p className="muted">Checking rooms…</p>}
      {clash && <p className="banner bad">{clash}</p>}
      <div className="bk-actions">
        {clash
          ? <button className="primary" disabled={busy} onClick={() => go(true)}>Move with the time clash</button>
          : <button className="primary" disabled={busy || !roomId} onClick={() => go()}>{busy ? 'Moving…' : 'Move'}</button>}
      </div>
    </Dialog>
  );
}

function EditDialog({ b, say, close, reload }) {
  const [f, setF] = useState({ inDay: b.startDay, inHm: b.inKnown ? b.inHm : '', outDay: b.endDay, outHm: b.outKnown ? b.outHm : '', rank: b.rank, name: b.name, unit: b.unit, mobile: b.mobile, guests: b.guests, special: b.special });
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { const r = await call('update', { id: b.id, ...f }); say(r.wa === 'sent' ? 'Booking changed. The guest has the new dates on WhatsApp.' : 'Booking changed.'); close(); reload(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Change ${b.who}`} onClose={close}>
      <form className="bk-form plain" onSubmit={save}>
        <div className="bk-grid">
          <label className="field">Arrival<input type="date" required value={f.inDay} onChange={set('inDay')} /></label>
          <label className="field">Time<input type="time" value={f.inHm} onChange={set('inHm')} /></label>
          <label className="field">Departure<input type="date" required value={f.outDay} min={f.inDay} onChange={set('outDay')} /></label>
          <label className="field">Time<input type="time" value={f.outHm} onChange={set('outHm')} /></label>
          {b.kind !== 'block' && <label className="field">Rank<input value={f.rank} onChange={set('rank')} maxLength={30} /></label>}
          <label className="field">{b.kind === 'block' ? 'What for' : 'Name'}<input required value={f.name} onChange={set('name')} maxLength={160} /></label>
          {b.kind !== 'block' && <label className="field">Unit<input value={f.unit} onChange={set('unit')} maxLength={80} /></label>}
          {b.kind !== 'block' && <label className="field">Mobile<input inputMode="numeric" value={f.mobile} onChange={set('mobile')} maxLength={14} /></label>}
          {b.kind !== 'block' && <label className="field">Guests<input type="number" min={1} max={20} value={f.guests} onChange={set('guests')} /></label>}
        </div>
        <label className="field">Notes<input value={f.special} onChange={set('special')} maxLength={300} /></label>
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save changes'}</button>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- today (mess staff and approvers)
const hh = (iso) => new Date(iso).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: false }).replace(':', '') + 'h';
const istD = (iso) => new Date(Date.parse(iso) + IST).toISOString().slice(0, 10);
const rupees = (n) => `₹${Number(n).toLocaleString('en-IN')}`;
function Today({ d, unitName, say, reload, onOpen }) {
  const [act, setAct] = useState(null); // { b, what: 'arrived' | 'departed' | 'bill' }
  const [occ, setOcc] = useState(null);
  useEffect(() => { if (d.from !== addDays(d.today, -1)) reload(addDays(d.today, -1)); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const now = Date.now();
  const guests = d.bookings.filter((b) => b.status === 'confirmed' && b.kind === 'guest');
  const arriving = guests.filter((b) => !b.arrived && b.startDay <= d.today && Date.parse(b.end) > now);
  const inHouse = guests.filter((b) => b.arrived && !b.departed && b.endDay > d.today);
  const leaving = guests.filter((b) => b.arrived && !b.departed && b.endDay <= d.today);
  const left = guests.filter((b) => b.departed && istD(b.departed) >= addDays(d.today, -1) && (!b.bill || b.bill.status !== 'paid'));
  const sendOcc = async () => { try { setOcc((await call('occupancy')).text); } catch (e) { say(e.message, true); } };
  const Card = ({ b, children, late }) => (
    <li className="bk-req">
      <button className="link bk-who-btn" onClick={() => onOpen(b)}><b>{b.who}</b>{b.unit && ` · ${b.unit}`}
        <small className={late ? 'bk-warn' : ''}>{b.room} · {b.span}{b.arrived ? ` · arrived ${hh(b.arrived)}` : ''}{b.departed ? ` · left ${hh(b.departed)}` : ''}{b.bill ? ` · bill ${rupees(b.bill.amount)} ${b.bill.status === 'paid' ? 'paid' : 'not paid'}` : ''}</small></button>
      <span className="bk-btns">{children}</span>
    </li>
  );
  const Section = ({ title, items, empty, render }) => (
    <><h3 className="bk-sub">{title} <span className="muted">· {items.length}</span></h3>
      {items.length ? <ul className="bk-list">{items.map(render)}</ul> : <p className="bk-none">{empty}</p>}</>
  );
  return (
    <section>
      <div className="bk-bar"><h2>Today, {short(d.today)}</h2><button className="ghost sm" onClick={sendOcc}>Tonight’s occupancy</button></div>
      <Section title="Arriving" items={arriving} empty="Nobody else is due today." render={(b) => (
        <Card key={b.id} b={b} late={b.inKnown && Date.parse(b.start) < now - 15 * 60e3}><button className="primary sm" onClick={() => setAct({ b, what: 'arrived' })}>Arrived</button></Card>)} />
      <Section title="Leaving today" items={leaving} empty="Nobody is due to leave today." render={(b) => (
        <Card key={b.id} b={b} late={b.outKnown && Date.parse(b.end) < now - 15 * 60e3}>
          <button className="ghost sm" onClick={() => setAct({ b, what: 'bill' })}>Bill</button>
          <button className="primary sm" onClick={() => setAct({ b, what: 'departed' })}>Left</button></Card>)} />
      <Section title="In the rooms" items={inHouse} empty="No guests in the rooms." render={(b) => (
        <Card key={b.id} b={b}><button className="ghost sm" onClick={() => setAct({ b, what: 'bill' })}>Bill</button>
          <button className="ghost sm" onClick={() => setAct({ b, what: 'departed' })}>Left early</button></Card>)} />
      {left.length > 0 && <Section title="Left, bill not paid" items={left} render={(b) => (
        <Card key={b.id} b={b}><button className="ghost sm" onClick={() => setAct({ b, what: 'bill' })}>Bill</button></Card>)} />}
      {act && (act.what === 'bill' ? <GuestBillDialog id={act.b.id} unitName={unitName} say={say} close={() => setAct(null)} done={reload} /> : <MarkDialog {...act} say={say} close={() => setAct(null)} reload={reload} />)}
      {occ && <OccDialog text={occ} say={say} close={() => setOcc(null)} />}
    </section>
  );
}

function MarkDialog({ b, what, say, close, reload }) {
  const [later, setLater] = useState(false);
  const [at, setAt] = useState('');
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    try {
      await call('mark', { id: b.id, what, ...(later && at ? { at: `${at}:00+05:30` } : {}) });
      say(what === 'arrived' ? `${b.who} marked arrived.` : `${b.who} marked left.`); close(); reload();
    } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`${what === 'arrived' ? 'Arrived' : 'Left'}: ${b.who}`} onClose={close}>
      <p className="muted">{b.room} · {b.span}</p>
      <label className="bk-check"><input type="checkbox" checked={later} onChange={(e) => setLater(e.target.checked)} /> It was earlier (pick the time, IST)</label>
      {later && <label className="field">When<input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} /></label>}
      {what === 'departed' && Date.parse(b.end) > Date.now() && <p className="banner">Leaving before the booked check-out frees the room from now.</p>}
      <div className="bk-actions"><button className="primary" disabled={busy || (later && !at)} onClick={go}>{busy ? 'Saving…' : later ? 'Save' : what === 'arrived' ? 'Arrived now' : 'Left now'}</button></div>
    </Dialog>
  );
}

function OccDialog({ text, say, close }) {
  const copy = async () => { try { await navigator.clipboard.writeText(text); say('Copied. Paste it in the WhatsApp group.'); } catch { say('Select the text and copy it.', true); } };
  return (
    <Dialog title="Tonight’s occupancy" onClose={close}>
      <pre className="bk-pre">{text}</pre>
      <div className="bk-actions"><button className="primary" onClick={copy}>Copy for WhatsApp</button></div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- history (approvers)
const ACTION = { 'people.add': 'Person added', 'people.edit': 'Person changed', 'people.remove': 'Person removed', 'people.approve': 'Access given', 'people.refuse': 'Access refused', 'people.ask': 'Asked for access', 'mess.arrived': 'Arrived', 'mess.departed': 'Left', 'mess.bill': 'Bill', 'mess.rates': 'Mess rates', 'mess.occupancy': 'Occupancy sent', 'room.request': 'Asked', 'room.book': 'Booked', 'room.approve': 'Approved', 'room.reject': 'Declined', 'room.cancel': 'Cancelled', 'room.move': 'Moved', 'room.update': 'Changed', 'room.restore': 'Restored', 'room.add': 'Room added', 'room.edit': 'Room changed' };
const when = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
function History({ say, reload }) {
  const [rows, setRows] = useState(null);
  const [busy, setBusy] = useState(null);
  const load = useCallback(() => call('history').then((r) => setRows(r.rows)).catch((e) => say(e.message, true)), [say]);
  useEffect(() => { load(); }, [load]);
  const undo = async (r) => {
    setBusy(r.id);
    try { await call('undo', { logId: r.id }); say('Undone.'); await load(); reload(); } catch (e) { say(e.message, true); } finally { setBusy(null); }
  };
  if (!rows) return <p className="muted">Loading…</p>;
  if (!rows.length) return <p className="bk-none">Nothing has changed yet.</p>;
  return (
    <section>
      <h2>History</h2>
      <ul className="bk-list">
        {rows.map((r) => (
          <li key={r.id} className="bk-req">
            <span><b>{ACTION[r.action] || r.action}</b> · {r.details}<small>{r.who} · {when(r.at)} IST</small></span>
            {r.undo && <button className="ghost sm" disabled={busy === r.id} onClick={() => undo(r)}>Undo</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}

// ---------------------------------------------------------------- book a room
const blank = (today) => ({ inDay: today, inHm: '', outDay: addDays(today, 1), outHm: '', rank: '', name: '', unit: '', mobile: '', guests: 1, special: '', block: false });
function Book({ d, say, done }) {
  const [f, setF] = useState(() => blank(d.today));
  const [fits, setFits] = useState(null);
  const [roomId, setRoomId] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => { const v = e.target.type === 'checkbox' ? e.target.checked : e.target.value; setF((x) => ({ ...x, [k]: v })); if (['inDay', 'inHm', 'outDay', 'outHm'].includes(k)) setFits(null); };
  const check = async () => {
    setBusy(true);
    try { const r = await call('fit', f); setFits(r.rooms); setRoomId(d.can.command ? r.rooms.find((x) => x.state !== 'clash')?.roomId ?? null : null); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const r = await call('request', { ...f, roomId });
      say(r.status === 'confirmed' ? waSay('Room booked.', r.wa) : 'Request sent. You will see it here once an approver decides.');
      setF(blank(d.today)); setFits(null); setRoomId(null); done();
    } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <form className="bk-form" onSubmit={send}>
      <h2>{d.can.command ? 'Book a room' : 'Ask for a room'}</h2>
      <div className="bk-grid">
        <label className="field">Arrival<input type="date" required value={f.inDay} min={addDays(d.today, -1)} onChange={set('inDay')} /></label>
        <label className="field">Time (if known)<input type="time" value={f.inHm} onChange={set('inHm')} /></label>
        <label className="field">Departure<input type="date" required value={f.outDay} min={f.inDay} onChange={set('outDay')} /></label>
        <label className="field">Time (if known)<input type="time" value={f.outHm} onChange={set('outHm')} /></label>
      </div>
      <button type="button" className="ghost" onClick={check} disabled={busy}>Check which rooms are free</button>
      {fits && (
        <div className="bk-fits" role="radiogroup" aria-label="Room">
          {!d.can.command && <label className={`bk-fit${roomId == null ? ' on' : ''}`}><input type="radio" name="room" checked={roomId == null} onChange={() => setRoomId(null)} /><span><b>Any room</b><small>The approver picks one</small></span></label>}
          {fits.map((r) => (
            <label key={r.roomId} className={`bk-fit ${r.state}${roomId === r.roomId ? ' on' : ''}`}>
              <input type="radio" name="room" disabled={r.state === 'clash'} checked={roomId === r.roomId} onChange={() => setRoomId(r.roomId)} />
              <span><b>{r.room}{r.reserve ? ' (Reserve)' : ''}</b><small>{r.why}</small></span>
              <em>{r.state === 'free' ? 'Free' : r.state === 'tight' ? 'Tight' : 'Taken'}</em>
            </label>
          ))}
        </div>
      )}
      {d.can.command && <label className="bk-check"><input type="checkbox" checked={f.block} onChange={set('block')} /> Block the room (no guest; e.g. repairs)</label>}
      <div className="bk-grid">
        {!f.block && <label className="field">Rank<input value={f.rank} onChange={set('rank')} maxLength={30} placeholder="Lt Col" /></label>}
        <label className="field">{f.block ? 'What for' : 'Guest’s name'}<input required value={f.name} onChange={set('name')} maxLength={160} /></label>
        {!f.block && <label className="field">Guest’s unit<input value={f.unit} onChange={set('unit')} maxLength={80} /></label>}
        {!f.block && <label className="field">Guest’s mobile<input inputMode="numeric" value={f.mobile} onChange={set('mobile')} maxLength={14} placeholder="10 digits" /></label>}
        {!f.block && <label className="field">Guests<input type="number" min={1} max={20} value={f.guests} onChange={set('guests')} /></label>}
      </div>
      <label className="field">Notes<input value={f.special} onChange={set('special')} maxLength={300} placeholder="Anything the mess should know" /></label>
      <button className="primary" disabled={busy || (d.can.command && !roomId)}>{busy ? 'Sending…' : d.can.command ? 'Book it' : 'Send request'}</button>
      {d.can.command && !roomId && <p className="muted small">Check which rooms are free and choose one.</p>}
    </form>
  );
}

// ---------------------------------------------------------------- approvals
function Approvals({ d, say, reload }) {
  const [act, setAct] = useState(null); // { b, mode: 'approve' | 'reject' }
  if (!d.pending.length) return <div className="bk-empty"><h2>Nothing waiting</h2><p>New requests show up here.</p></div>;
  return (
    <section>
      <h2>Waiting for approval</h2>
      <ul className="bk-list">
        {d.pending.map((b) => (
          <li key={b.id} className="bk-req">
            <span><b>{b.who}</b>{b.unit && ` · ${b.unit}`}<small>{b.room || 'Any room'} · {b.span} · asked by {b.askedBy}</small></span>
            {b.mayDecide ? (
              <span className="bk-btns">
                <button className="ghost sm" onClick={() => setAct({ b, mode: 'reject' })}>Decline</button>
                <button className="primary sm" onClick={() => setAct({ b, mode: 'approve' })}>Approve</button>
              </span>
            ) : <small className="muted">Reserve room: for the CO</small>}
          </li>
        ))}
      </ul>
      {act && <Decide {...act} say={say} close={() => setAct(null)} reload={reload} />}
    </section>
  );
}

function Decide({ b, mode, say, close, reload }) {
  const [fits, setFits] = useState(null);
  const [roomId, setRoomId] = useState(b.roomId);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (mode !== 'approve') return;
    call('fit', { inDay: b.startDay, inHm: b.inHm, outDay: b.endDay, outHm: b.outHm, exceptId: b.id })
      .then((r) => { setFits(r.rooms); if (!b.roomId) setRoomId(r.rooms.find((x) => x.state !== 'clash')?.roomId ?? null); })
      .catch((e) => say(e.message, true));
  }, [b, mode, say]);
  const go = async () => {
    setBusy(true);
    try {
      const r = await call('decide', mode === 'approve' ? { id: b.id, decision: 'approve', roomId } : { id: b.id, decision: 'reject', reason });
      say(mode === 'approve' ? waSay('Approved.', r.wa) : 'Declined. The officer sees your reason.');
      close(); reload();
    } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`${mode === 'approve' ? 'Approve' : 'Decline'}: ${b.who}`} onClose={close}>
      <p className="muted">{b.span} · {b.guests} guest{b.guests > 1 ? 's' : ''}{b.special ? ` · ${b.special}` : ''}</p>
      {mode === 'approve' ? (
        fits ? (
          <div className="bk-fits" role="radiogroup" aria-label="Room to give">
            {fits.map((r) => (
              <label key={r.roomId} className={`bk-fit ${r.state}${roomId === r.roomId ? ' on' : ''}`}>
                <input type="radio" name="room" disabled={r.state === 'clash'} checked={roomId === r.roomId} onChange={() => setRoomId(r.roomId)} />
                <span><b>{r.room}{r.reserve ? ' (Reserve)' : ''}</b><small>{r.why}</small></span>
                <em>{r.state === 'free' ? 'Free' : r.state === 'tight' ? 'Tight' : 'Taken'}</em>
              </label>
            ))}
          </div>
        ) : <p className="muted">Checking rooms…</p>
      ) : (
        <label className="field">Reason<input autoFocus value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="The officer sees this" /></label>
      )}
      <div className="bk-actions">
        <button className="primary" disabled={busy || (mode === 'approve' ? !roomId : !reason.trim())} onClick={go}>{busy ? 'Saving…' : mode === 'approve' ? 'Approve' : 'Decline'}</button>
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- people (CO, 2IC, Super Admin)
const ROLE_OPTS = [['officer', 'Officer'], ['approver', 'Approver'], ['mess', 'Mess staff'], ['viewer', 'View only'], ['jazz', 'Jazz Band staff'], ['pipe', 'Pipe Band staff'], ['bandnco', 'Band NCO'], ['pri', 'PRI clerk']];
const KIND_OPTS = [['other', 'Approver'], ['2ic', '2IC'], ['co', 'CO'], ['super', 'Super Admin']];
const roleName = (p) => (p.role === 'approver' ? (KIND_OPTS.find(([k]) => k === p.kind)?.[1] || 'Approver') : ROLE_OPTS.find(([k]) => k === p.role)?.[1] || p.role);
function People({ say, reload }) {
  const [data, setData] = useState(null);
  const [edit, setEdit] = useState(null);
  const [q, setQ] = useState('');
  const load = useCallback(() => call('people').then(setData).catch((e) => say(e.message, true)), [say]);
  useEffect(() => { load(); }, [load]);
  const act = async (action, body, msg) => {
    try { await call(action, body); say(msg); await load(); reload(); } catch (e) { say(e.message, true); }
  };
  if (!data) return <p className="muted">Loading…</p>;
  const asking = data.people.filter((p) => p.status === 'pending');
  const find = q.trim().toLowerCase();
  const active = data.people.filter((p) => p.status === 'active' && (!find || `${p.rank} ${p.name} ${p.mobile}`.toLowerCase().includes(find)));
  return (
    <section>
      <div className="bk-bar"><h2>People</h2><button className="primary sm" onClick={() => setEdit({ rank: '', name: '', mobile: '', role: 'officer', kind: 'other' })}>Add a person</button></div>
      {asking.length > 0 && <>
        <h3 className="bk-sub">Asking for access · {asking.length}</h3>
        <ul className="bk-list">{asking.map((p) => (
          <li key={p.id} className="bk-req"><span><b>{[p.rank, p.name].filter(Boolean).join(' ')}</b><small>{p.mobile.slice(0, 5)} {p.mobile.slice(5)}</small></span>
            <span className="bk-btns">
              <button className="ghost sm" onClick={() => act('person.remove', { id: p.id }, 'Request refused.')}>Refuse</button>
              <button className="ghost sm" onClick={() => act('person.approve', { id: p.id, role: 'mess' }, 'Added as mess staff.')}>As mess staff</button>
              <button className="primary sm" onClick={() => act('person.approve', { id: p.id, role: 'officer' }, 'Added as an officer.')}>As officer</button>
            </span></li>))}
        </ul>
      </>}
      <h3 className="bk-sub">In the unit · {data.people.filter((p) => p.status === 'active').length}</h3>
      <input className="bk-search" placeholder="Search name or mobile" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
      <ul className="bk-list">{active.map((p) => (
        <li key={p.id}><button onClick={() => setEdit(p)}>
          <span><b>{[p.rank, p.name].filter(Boolean).join(' ')}</b>{p.id === data.me && ' (you)'}<small>{p.mobile.slice(0, 5)} {p.mobile.slice(5)}{p.lastSeen ? ` · last seen ${when(p.lastSeen)} IST` : ' · not signed in yet'}</small></span>
          <span className={`bk-chip${p.role === 'approver' ? '' : ' cancelled'}`}>{roleName(p)}</span>
        </button></li>))}
      </ul>
      {edit && <PersonDialog p={edit} sup={data.super} me={data.me} say={say} close={() => setEdit(null)} done={() => { setEdit(null); load(); reload(); }} />}
    </section>
  );
}
function PersonDialog({ p, sup, me, say, close, done }) {
  const [f, setF] = useState({ ...p, kind: p.kind || 'other' });
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const high = (x) => x.role === 'approver' && ['co', '2ic', 'super'].includes(x.kind);
  const locked = !sup && p.id && high(p);
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await call('person.save', f); say(p.id ? 'Saved.' : `${f.name} added. They can sign in now.`); done(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  const remove = async () => {
    setBusy(true);
    try { await call('person.remove', { id: p.id }); say(`${p.name} removed and signed out.`); done(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={p.id ? `${[p.rank, p.name].filter(Boolean).join(' ')}` : 'Add a person'} onClose={close}>
      {locked && <p className="banner">Only the Super Admin can change the CO, 2IC or a Super Admin.</p>}
      <form className="bk-form plain" onSubmit={save}>
        <fieldset disabled={locked} className="bk-fs">
          <div className="bk-grid">
            <label className="field">Rank<input value={f.rank} onChange={set('rank')} maxLength={30} placeholder="Capt" /></label>
            <label className="field">Name<input required autoFocus={!p.id} value={f.name} onChange={set('name')} maxLength={120} /></label>
            <label className="field">Mobile<input required inputMode="numeric" value={f.mobile} onChange={set('mobile')} maxLength={14} placeholder="10 digits" /></label>
          </div>
          <div className="bk-seg" role="radiogroup" aria-label="Role">
            {ROLE_OPTS.map(([v, l]) => <label key={v} className={f.role === v ? 'on' : ''}><input type="radio" name="role" checked={f.role === v} onChange={() => setF((x) => ({ ...x, role: v }))} />{l}</label>)}
          </div>
          {f.role === 'approver' && (
            <div className="bk-seg" role="radiogroup" aria-label="Which approver">
              {KIND_OPTS.filter(([v]) => sup || v === 'other').map(([v, l]) => <label key={v} className={f.kind === v ? 'on' : ''}><input type="radio" name="kind" checked={f.kind === v} onChange={() => setF((x) => ({ ...x, kind: v }))} />{l}</label>)}
            </div>
          )}
          <button className="primary" disabled={busy}>{busy ? 'Saving…' : p.id ? 'Save' : 'Add'}</button>
        </fieldset>
      </form>
      {p.id && p.id !== me && !locked && (sure
        ? <div className="bk-actions"><p className="banner bad">{p.name} will be signed out on every phone and can no longer sign in.</p><button className="ghost danger" disabled={busy} onClick={remove}>Yes, remove {p.name}</button></div>
        : <button className="ghost danger sm" onClick={() => setSure(true)}>Remove from the unit</button>)}
    </Dialog>
  );
}

// ---------------------------------------------------------------- rooms (CO, 2IC, Super Admin)
const newRoom = { name: '', grp: 'Main', note: '', reserve: false, defaultIn: '12:00', defaultOut: '10:00', active: true };
function WaLine({ wa }) {
  const t = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }).replace(/(\d\d):(\d\d)$/, '$1$2h');
  const s = wa.status;
  if (s === 'sent' || s === 'delivered' || s === 'read') return <>Confirmation sent{wa.sent ? ` ${t(wa.sent)}` : ''}</>;
  if (s === 'scheduled') return <>Confirmation goes {wa.due ? t(wa.due) : 'shortly'}</>;
  if (s === 'sending') return <>Sending…</>;
  if (s === 'failed') return <span className="bk-warn">Not sent: {wa.error || 'unknown error'}</span>;
  if (s === 'off') return <>Not sent (WhatsApp to guests is off)</>;
  if (s === 'held') return <>Not sent (the unit is not live yet)</>;
  if (s === 'no number') return <>Not sent (no guest mobile)</>;
  if (s === 'stopped') return <>Stopped before it went</>;
  return <>Not sent</>;
}

const DELAY_OPTS = [[0, 'At once'], [10, 'After 10 min'], [30, 'After 30 min'], [60, 'After 1 hour']];
function GuestWa({ g, say, reload }) {
  const [busy, setBusy] = useState(false);
  const [place, setPlace] = useState(g.place);
  const save = async (data, ok) => {
    setBusy(true);
    try { await call('wa.settings', data); say(ok); reload(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  return (
    <div className="bk-wa">
      <label className="bk-switch">
        <input type="checkbox" checked={g.on} disabled={busy} onChange={(e) => save({ on: e.target.checked }, e.target.checked ? 'Guests now get a WhatsApp when their room is confirmed.' : 'WhatsApp to guests is off.')} />
        <span className="bk-knob" aria-hidden="true" />
        <span><b>WhatsApp to guests</b><small>{g.on ? 'The guest gets the dates (never the room) when the booking is confirmed, changed or cancelled.' : 'Guests are not told on WhatsApp. Bookings still work as normal.'}</small></span>
      </label>
      {g.on && (
        <>
          <div className="bk-seg" role="radiogroup" aria-label="When the confirmation goes">
            {DELAY_OPTS.map(([v, label]) => (
              <label key={v} className={g.delay === v ? 'on' : ''}><input type="radio" name="delay" checked={g.delay === v} disabled={busy} onChange={() => save({ delay: v }, `Confirmations now go ${label.toLowerCase()}.`)} />{label}</label>
            ))}
          </div>
          <form className="bk-wa-line" onSubmit={(e) => { e.preventDefault(); save({ place }, 'Saved.'); }}>
            <label className="field">The guest is told: “Your guest room at … is confirmed”<input value={place} maxLength={80} onChange={(e) => setPlace(e.target.value)} /></label>
            {place.trim() !== g.place && <button className="primary sm" disabled={busy}>Save</button>}
          </form>
        </>
      )}
    </div>
  );
}

function Rooms({ d, say, reload }) {
  const [edit, setEdit] = useState(null);
  return (
    <section>
      <div className="bk-bar"><h2>Guest rooms</h2><button className="primary sm" onClick={() => setEdit({ ...newRoom })}>Add a room</button></div>
      {d.guestWa && <GuestWa g={d.guestWa} say={say} reload={reload} />}
      {d.rooms.length ? (
        <ul className="bk-list">
          {d.rooms.map((r) => (
            <li key={r.id}><button onClick={() => setEdit({ ...r })}>
              <span><b>{r.name}</b>{r.reserve && ' · Reserve'}<small>{r.grp} · in {r.defaultIn.replace(':', '')}h, out {r.defaultOut.replace(':', '')}h{r.note ? ` · ${r.note}` : ''}</small></span>
              {!r.active && <span className="bk-chip cancelled">Not in use</span>}
            </button></li>
          ))}
        </ul>
      ) : <p className="bk-none">No rooms yet. Add the first one.</p>}
      {edit && <RoomDialog r={edit} say={say} close={() => setEdit(null)} reload={reload} />}
    </section>
  );
}
function RoomDialog({ r, say, close, reload }) {
  const [f, setF] = useState(r);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await call('room.save', f); say('Room saved.'); close(); reload(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={r.id ? `Edit ${r.name}` : 'Add a room'} onClose={close}>
      <form className="bk-form plain" onSubmit={save}>
        <div className="bk-grid">
          <label className="field">Name<input required autoFocus value={f.name} onChange={set('name')} maxLength={40} placeholder="Room 1" /></label>
          <label className="field">Group<input value={f.grp} onChange={set('grp')} maxLength={20} /></label>
          <label className="field">Usual check-in<input type="time" value={f.defaultIn} onChange={set('defaultIn')} /></label>
          <label className="field">Usual check-out<input type="time" value={f.defaultOut} onChange={set('defaultOut')} /></label>
        </div>
        <label className="field">Note<input value={f.note} onChange={set('note')} maxLength={120} /></label>
        <label className="bk-check"><input type="checkbox" checked={f.reserve} onChange={set('reserve')} /> Reserve room (only the CO and Super Admin give it)</label>
        <label className="bk-check"><input type="checkbox" checked={f.active} onChange={set('active')} /> In use</label>
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save room'}</button>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- bands
const BAND_STATUS = { confirmed: 'Confirmed', requested: 'Waiting', rejected: 'Not approved', cancelled: 'Cancelled' };
const bandDay = (day) => `${dow(day)} ${short(day)}`;

function Bands({ d, say }) {
  const [b, setB] = useState(null);
  const [form, setForm] = useState(null); // a new or changed booking
  const [open, setOpen] = useState(null);
  const [hours, setHours] = useState(null);
  const load = useCallback(async () => { try { setB(await call('bands')); } catch (e) { say(e.message, true); } }, [say]);
  useEffect(() => { load(); }, [load]);
  if (!b) return <p className="bk-none">Loading…</p>;
  const days = [];
  for (const x of b.list) { const last = days[days.length - 1]; if (last?.day === x.day) last.items.push(x); else days.push({ day: x.day, items: [x] }); }
  return (
    <section>
      <div className="bk-bar">
        <h2>Bands</h2>
        {b.can.book && b.bands.length > 0 && <button className="primary sm" onClick={() => setForm({ band: b.bands[0].key, day: addDays(d.today, 1), tbc: false })}>Book a band</button>}
      </div>
      {!b.bands.length ? <div className="bk-empty"><h2>No bands</h2><p>{d.can.settings ? 'Turn on a band under Settings.' : 'Your unit has not turned on its bands yet.'}</p></div> : (
        <>
          {b.waiting.length > 0 && (
            <>
              <h3 className="bk-sub">Waiting for approval · {b.waiting.length}</h3>
              <ul className="bk-list">{b.waiting.map((x) => <BandRow key={x.id} x={x} onOpen={setOpen} />)}</ul>
            </>
          )}
          {b.dues.length > 0 && (
            <>
              <h3 className="bk-sub">Payments due · {b.dues.length}</h3>
              <ul className="bk-list">{b.dues.map((x) => <BandRow key={x.id} x={x} onOpen={setOpen} showDay />)}</ul>
            </>
          )}
          {b.hours.length > 0 && (
            <>
              <h3 className="bk-sub">Hours played</h3>
              <ul className="bk-list">{b.hours.map((x) => <HoursRow key={x.id} x={x} onOpen={setHours} />)}</ul>
            </>
          )}
          <h3 className="bk-sub">Coming up</h3>
          {days.length ? days.map((g) => (
            <div key={g.day} className="bk-band-day">
              <div className="bk-band-date"><b>{dow(g.day)}</b><span>{short(g.day)}</span></div>
              <ul className="bk-list">{g.items.map((x) => <BandRow key={x.id} x={x} onOpen={setOpen} />)}</ul>
            </div>
          )) : <p className="bk-none">No band bookings in the next two months.</p>}
          {b.mine.length > 0 && (
            <>
              <h3 className="bk-sub">Asked by you</h3>
              <ul className="bk-list">{b.mine.map((x) => <BandRow key={x.id} x={x} onOpen={setOpen} showDay />)}</ul>
            </>
          )}
        </>
      )}
      {open && <BandDialog x={open} can={b.can} say={say} close={() => setOpen(null)} edit={() => { setForm({ ...open, tbc: open.timeTbc }); setOpen(null); }} done={() => { setOpen(null); load(); }} changed={load} />}
      {hours && <HoursDialog x={hours} say={say} close={() => setHours(null)} done={() => { setHours(null); load(); }} />}
      {form && <BandForm f0={form} bands={b.bands} can={b.can} today={d.today} say={say} close={() => setForm(null)} done={() => { setForm(null); load(); }} />}
    </section>
  );
}

function BandRow({ x, onOpen, showDay }) {
  return (
    <li><button onClick={() => onOpen(x)}>
      <span className="bk-band-row"><span className={`bk-band-dot ${x.band}`} aria-hidden="true" />
        <span><b>{x.occasion}</b> · {x.bandName}<small>{showDay ? `${bandDay(x.day)} · ` : ''}{x.play}{x.venue ? ` · ${x.venue}` : ''}{x.missing.length ? ` · missing ${x.missing.join(', ')}` : ''}</small></span></span>
      {x.money && x.status === 'confirmed' ? <span className={`bk-chip bk-pay-${x.money.check ? 'check' : x.money.state}`}>{moneyChip(x.money)}</span> : <span className={`bk-chip ${x.status}`}>{BAND_STATUS[x.status] || x.status}</span>}
    </button></li>
  );
}

function BandDialog({ x, can, say, close, edit, done, changed }) {
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState(null); // 'reject' | 'cancel' | 'force'
  const run = async (action, data, ok) => {
    setBusy(true);
    try { const r = await call(action, { id: x.id, ...data }); say(r.warn ? `${ok} ${r.warn}` : ok); done(); }
    catch (e) { if (/already booked then/.test(e.message) && action === 'band.decide') setMode('force'); say(e.message, true); }
    finally { setBusy(false); }
  };
  const live = ['requested', 'confirmed'].includes(x.status);
  return (
    <Dialog title={x.occasion} onClose={close}>
      <dl className="bk-dl">
        <dt>Band</dt><dd>{x.bandName}</dd>
        <dt>Status</dt><dd><span className={`bk-chip ${x.status}`}>{BAND_STATUS[x.status] || x.status}</span></dd>
        <dt>When</dt><dd>{bandDay(x.day)}{x.endDay !== x.day ? ` – ${bandDay(x.endDay)}` : ''} · {x.play}</dd>
        {x.report && <><dt>Report</dt><dd>{x.report.replace(':', '')}h</dd></>}
        <dt>Venue</dt><dd>{x.venue || '–'}</dd>
        {x.dress && <><dt>Dress</dt><dd>{x.dress}</dd></>}
        {(x.contactName || x.contactMobile) && <><dt>Contact</dt><dd>{x.contactName}{x.contactMobile && <> · <a href={`tel:+91${x.contactMobile}`}>{x.contactMobile.slice(0, 5)} {x.contactMobile.slice(5)}</a></>}{x.category ? ` · ${x.category === 'retired' ? 'Retired' : 'Serving'}` : ''}</dd></>}
        <dt>Asked by</dt><dd>{x.askedBy || '–'}</dd>
        {x.decidedBy && <><dt>Decided by</dt><dd>{x.decidedBy}</dd></>}
        {x.reason && <><dt>Reason</dt><dd>{x.reason}</dd></>}
        {x.missing.length > 0 && <><dt>Missing</dt><dd className="bk-warn">{x.missing.join(', ')}</dd></>}
      </dl>
      {x.money && <BandMoney x={x} say={say} changed={changed} />}
      {can.approve && x.status === 'requested' && mode !== 'reject' && mode !== 'cancel' && (
        <div className="bk-actions">
          <button className="primary" disabled={busy} onClick={() => run('band.decide', { decision: 'approve', force: mode === 'force' }, 'Approved.')}>{mode === 'force' ? 'Approve anyway' : 'Approve'}</button>
          <button className="ghost" disabled={busy} onClick={() => setMode('reject')}>Decline</button>
        </div>
      )}
      {(mode === 'reject' || mode === 'cancel') && (
        <div className="bk-actions">
          <label className="field">{mode === 'reject' ? 'Why not (the officer sees this)' : 'Reason for cancelling'}<input value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} autoFocus /></label>
          <button className="ghost danger" disabled={busy || (!reason.trim() && (mode === 'reject' || x.status === 'confirmed'))}
            onClick={() => (mode === 'reject' ? run('band.decide', { decision: 'reject', reason }, 'Declined.') : run('band.cancel', { reason }, 'Band booking cancelled.'))}>{mode === 'reject' ? 'Decline' : 'Cancel the booking'}</button>
        </div>
      )}
      {live && !mode && (
        <div className="bk-row-btns">
          {can.approve && <button className="ghost sm" onClick={edit}>Change</button>}
          {(can.approve || x.status === 'requested') && <button className="ghost sm danger" onClick={() => setMode('cancel')}>{x.status === 'requested' && !can.approve ? 'Withdraw request' : 'Cancel'}</button>}
        </div>
      )}
    </Dialog>
  );
}

function BandForm({ f0, bands, can, today, say, close, done }) {
  const [f, setF] = useState({ occasion: '', endDay: '', from: '', to: '', report: '', venue: '', dress: '', contactName: '', contactMobile: '', category: '', ...f0 });
  const [busy, setBusy] = useState(false);
  const [force, setForce] = useState(false);
  const set = (key) => (e) => setF((x) => ({ ...x, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const editing = !!f0.id;
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    const data = { ...f, from: f.tbc ? '' : f.from, to: f.tbc ? '' : f.to, force };
    try {
      const r = editing ? await call('band.update', data) : await call('band.request', data);
      const ok = editing ? 'Band booking changed.' : r.status === 'confirmed' ? 'Band booked.' : 'Request sent. An approver decides.';
      say(r.warn ? `${ok} ${r.warn}` : r.clash ? `${ok} Note: the band is already booked then (${r.clash}).` : ok);
      done();
    } catch (err) { if (/already booked then/.test(err.message)) setForce(true); say(err.message, true); }
    finally { setBusy(false); }
  };
  return (
    <Dialog title={editing ? 'Change band booking' : can.direct ? 'Book a band' : 'Ask for a band'} onClose={close}>
      <form className="bk-form bk-band-form" onSubmit={save}>
        <div className="bk-seg" role="radiogroup" aria-label="Band">
          {bands.map((x) => <label key={x.key} className={f.band === x.key ? 'on' : ''}><input type="radio" name="band" checked={f.band === x.key} onChange={() => setF((y) => ({ ...y, band: x.key }))} />{x.name}</label>)}
        </div>
        <label className="field">Occasion<input required value={f.occasion} onChange={set('occasion')} maxLength={160} placeholder="e.g. Regimental dinner" /></label>
        <div className="bk-grid">
          <label className="field">Date<input type="date" required value={f.day} min={addDays(today, -1)} onChange={set('day')} /></label>
          <label className="field">Last day (if more than one)<input type="date" value={f.endDay === f.day ? '' : f.endDay} min={f.day} onChange={set('endDay')} /></label>
        </div>
        <label className="bk-check"><input type="checkbox" checked={!!f.tbc} onChange={set('tbc')} /> Time not known yet</label>
        {!f.tbc && (
          <div className="bk-grid">
            <label className="field">Plays from<input type="time" required value={f.from} onChange={set('from')} /></label>
            <label className="field">Until<input type="time" required value={f.to} onChange={set('to')} /></label>
          </div>
        )}
        <div className="bk-grid">
          <label className="field">Venue<input value={f.venue} onChange={set('venue')} maxLength={200} placeholder="Can be added later" /></label>
          <label className="field">Dress<input value={f.dress} onChange={set('dress')} maxLength={60} placeholder="e.g. Ceremonial" /></label>
        </div>
        <div className="bk-grid">
          <label className="field">Contact name<input value={f.contactName} onChange={set('contactName')} maxLength={80} /></label>
          <label className="field">Contact mobile<input type="tel" inputMode="numeric" value={f.contactMobile} onChange={set('contactMobile')} placeholder="10 digits" /></label>
        </div>
        <div className="bk-seg" role="radiogroup" aria-label="Booked for">
          {[['serving', 'Serving'], ['retired', 'Retired'], ['', 'Not known yet']].map(([v, l]) => <label key={l} className={f.category === v ? 'on' : ''}><input type="radio" name="cat" checked={f.category === v} onChange={() => setF((y) => ({ ...y, category: v }))} />{l}</label>)}
        </div>
        {can.approve && !can.direct && !editing && <label className="bk-check"><input type="checkbox" checked={!!f.book} onChange={set('book')} /> Book it now (no approval needed)</label>}
        <button className="primary" disabled={busy}>{busy ? 'Please wait…' : force ? 'Save anyway (the band is already booked then)' : editing ? 'Save changes' : can.direct || f.book ? 'Book the band' : 'Send request'}</button>
      </form>
    </Dialog>
  );
}

// ---------------------------------------------------------------- unit settings (CO, 2IC, Super Admin)
const MODULE_TEXT = { rooms: 'Guest rooms: calendar, requests, approvals and the mess screen.', jazz: 'Book the Jazz Band for an occasion.', pipe: 'Book the Pipe Band for an occasion.' };
function UnitSettings({ d, say, reload }) {
  const [busy, setBusy] = useState(false);
  const flip = async (key, on) => {
    setBusy(true);
    try { await call('module.set', { key, on }); say(`${d.modules[key].name} turned ${on ? 'on' : 'off'}.`); await reload(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  return (
    <section>
      <div className="bk-bar"><h2>Settings</h2></div>
      <div className="bk-wa bk-mods">
        <h3>Modules</h3>
        <p className="muted">Turn on what your unit uses. People in the unit only see the modules that are on.</p>
        {Object.entries(d.modules).map(([key, x]) => (
          <label key={key} className={`bk-switch${x.allowed ? '' : ' bk-locked'}`} title={x.allowed ? '' : 'Not available for your unit'}>
            <input type="checkbox" checked={x.on} disabled={busy || !x.allowed} onChange={(e) => flip(key, e.target.checked)} />
            <span className="bk-knob" aria-hidden="true" />
            <span><b>{x.name}</b><small>{x.allowed ? MODULE_TEXT[key] : 'Not available for your unit. Ask the platform team to allow it.'}</small></span>
          </label>
        ))}
      </div>
      {d.bandFees && <BandFees f0={d.bandFees} say={say} reload={reload} />}
      {d.bandAccount && <BandAccount a0={d.bandAccount} say={say} reload={reload} />}
      {d.messRates && <MessRates r0={d.messRates} rooms={d.rooms} say={say} reload={reload} />}
      {d.can.domains && <OwnAddress say={say} />}
    </section>
  );
}

function HoursRow({ x, onOpen }) {
  const p = x.perf;
  const missing = p.days.filter((d) => d.open && d.hours == null).length;
  return (
    <li><button onClick={() => onOpen(x)}>
      <span className="bk-band-row"><span className={`bk-band-dot ${x.band}`} aria-hidden="true" />
        <span><b>{x.occasion}</b> · {x.bandName}<small>{bandDay(x.day)}{x.endDay !== x.day ? ` – ${bandDay(x.endDay)}` : ''} · {p.days.map((d) => (d.hours == null ? '–' : `${d.hours} h`)).join(', ')}{p.by ? ` · by ${p.by}` : ''}</small></span></span>
      <span className={`bk-chip ${missing ? 'requested' : 'confirmed'}`}>{missing ? 'Enter hours' : p.locked ? 'Locked' : 'Entered'}</span>
    </button></li>
  );
}

function HoursDialog({ x, say, close, done }) {
  const p = x.perf;
  const [h, setH] = useState(p.days.map((d) => (d.hours == null ? '' : String(d.hours))));
  const [busy, setBusy] = useState(false);
  const lock = new Date(p.lockAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
  const save = async () => {
    setBusy(true);
    try { const r = await call('band.hours', { id: x.id, hours: h }); say(r.same ? 'Nothing changed.' : 'Hours played saved.'); done(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Hours played · ${x.occasion}`} onClose={close}>
      <p className="muted">{x.bandName} · {x.play}{x.venue ? ` · ${x.venue}` : ''}</p>
      <div className="bk-hours">
        {p.days.map((d, i) => (
          <label key={d.day} className={`bk-hour${d.open ? '' : ' wait'}`}>
            <span>{bandDay(d.day)}</span>
            <div className="bk-steps" role="group" aria-label={`Hours on ${bandDay(d.day)}`}>
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <button type="button" key={n} disabled={!p.canEnter || !d.open} className={h[i] === String(n) ? 'on' : ''} onClick={() => setH((a) => a.map((v, j) => (j === i ? String(n) : v)))}>{n}</button>
              ))}
              <input type="number" min={1} max={12} inputMode="numeric" aria-label="Other" placeholder="+" disabled={!p.canEnter || !d.open} value={Number(h[i]) > 6 ? h[i] : ''} onChange={(e) => setH((a) => a.map((v, j) => (j === i ? e.target.value : v)))} />
            </div>
            {!d.open && <small>After the band plays</small>}
          </label>
        ))}
      </div>
      <p className="muted bk-small">{p.locked ? 'Locked. Only the CO or the Super Admin can change these now.' : `Can be entered or corrected until ${lock}.`}</p>
      {p.canEnter && <button className="primary" disabled={busy} onClick={save}>{busy ? 'Saving…' : 'Save hours played'}</button>}
    </Dialog>
  );
}

// ---------------------------------------------------------------- band fees and payments
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const moneyChip = (m) => (m.check ? 'Screenshot to check' : { nocharge: 'No charge', unknown: 'Fee not set', paid: 'Paid', over: `${inr(m.over)} to return`, advance: `Advance ${inr(m.advance)} due`, balance: `Balance ${inr(m.balance)}` }[m.state]);
const whenAt = (iso) => new Date(iso).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false });
const PAY_KINDS = [['advance', 'Advance'], ['balance', 'Balance'], ['full', 'Full amount'], ['refund', 'Refund']];
const PAY_MODES = [['upi', 'UPI'], ['bank', 'Bank transfer'], ['cash', 'Cash'], ['cheque', 'Cheque'], ['dd', 'DD']];
const PAY_STATUS = { received: '', pending: 'To clear', bounced: 'Bounced', removed: 'Removed' };

function BandMoney({ x, say, changed }) {
  const [p, setP] = useState(null);
  const [form, setForm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null); // { kind: 'remove' | 'nocharge', id }
  const [text, setText] = useState('');
  const load = useCallback(async () => { try { setP(await call('band.pays', { id: x.id })); } catch (e) { say(e.message, true); } }, [x.id, say]);
  useEffect(() => { load(); }, [load]);
  const after = async (r, ok) => { say(ok); setAsk(null); setText(''); await load(); changed?.(); return r; };
  const settle = async (payId, outcome, reason) => {
    setBusy(true);
    try { await after(await call('band.pay.settle', { payId, outcome, reason }), { cleared: 'Marked cleared.', bounced: 'Marked bounced.', remove: 'Payment removed.' }[outcome]); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const noCharge = async (on) => {
    setBusy(true);
    try { await after(await call('band.nocharge', { id: x.id, on, note: text }), on ? 'Marked No charge.' : 'Charged again.'); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const askWa = async () => {
    setBusy(true);
    try { await call('band.ask', { id: x.id, what: m.state }); say(`The ${m.state} was asked on WhatsApp, with the payment link.`); await load(); changed?.(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const m = p?.money || x.money;
  return (
    <div className="bk-money">
      <div className="bk-money-head"><h4>Payment</h4><span className={`bk-chip bk-pay-${m.check ? 'check' : m.state}`}>{moneyChip(m)}</span></div>
      {m.state === 'unknown' ? <p className="muted bk-small">Set Serving or Retired on the booking (Change) to work out the fee.</p> : !m.nocharge && (
        <dl className="bk-dl bk-money-dl">
          <dt>Fee</dt><dd>{m.perDay.length > 1 ? `${m.perDay.length} days · ` : ''}{m.perDay.map((d) => `${d.hours} h${d.entered ? '' : '*'}`).join(', ')} · <b>{inr(m.total)}</b>{!m.complete && <small className="muted"> *hours not entered yet: {m.included} h counted</small>}</dd>
          <dt>Advance</dt><dd>{m.advPaid ? `${inr(m.advPaid)} received` : `${inr(m.advance)} due`}</dd>
          {m.balPaid > 0 && <><dt>Balance paid</dt><dd>{inr(m.balPaid)}</dd></>}
          {m.refund > 0 && <><dt>Refunded</dt><dd>{inr(m.refund)}</dd></>}
          <dt>{m.over ? 'To return' : 'Balance'}</dt><dd><b>{inr(m.over || m.balance)}</b></dd>
        </dl>
      )}
      {m.nocharge && <p className="muted bk-small">No charge: {x.nocharge}</p>}
      {['advance', 'balance'].map((w) => m.shots?.[w]?.gone && <p key={w} className="muted bk-small">{w === 'advance' ? 'Advance' : 'Balance'} screenshot uploaded {whenAt(m.shots[w].at)}{m.shots[w].ref ? ` · UTR ${m.shots[w].ref}` : ''} · deleted after 60 days</p>)}
      {['advance', 'balance'].map((w) => m.shots?.[w] && !m.shots[w].gone && (
        <a key={w} className="bk-shot" href={`/api/booking/shot?id=${x.id}${w === 'balance' ? '&bal=1' : ''}`} target="_blank" rel="noreferrer">
          <b>{w === 'advance' ? 'Advance' : 'Balance'} screenshot</b><small>Uploaded {whenAt(m.shots[w].at)}{m.shots[w].ref ? ` · UTR ${m.shots[w].ref}` : ''} · Open</small>
        </a>
      ))}
      {['advance', 'balance'].map((w) => m.asked?.[w] && <p key={w} className="muted bk-small">{w === 'advance' ? 'Advance' : 'Balance'} asked on WhatsApp {whenAt(m.asked[w])}</p>)}
      {p?.marks.length > 0 && (
        <ul className="bk-marks">
          {p.marks.map((k) => (
            <li key={k.id} className={k.status}>
              <div><b>{k.kindName} {inr(k.amount)}</b> · {k.modeName}{k.ref ? ` ${k.ref}` : ''}{k.bank ? ` (${k.bank})` : ''}{k.receivedBy ? ` · to ${k.receivedBy}` : ''}
                {PAY_STATUS[k.status] && <span className={`bk-chip ${k.status === 'pending' ? 'requested' : 'cancelled'}`}>{PAY_STATUS[k.status]}</span>}
                <small>{short(k.day)} · by {k.by}{k.note ? ` · ${k.note}` : ''}</small></div>
              {p.can.mark && k.status === 'pending' && <span className="bk-row-btns"><button className="ghost sm" disabled={busy} onClick={() => settle(k.id, 'cleared')}>Cleared</button><button className="ghost sm danger" disabled={busy} onClick={() => settle(k.id, 'bounced')}>Bounced</button></span>}
              {p.can.mark && ['received', 'pending'].includes(k.status) && ask?.id !== k.id && <button className="bk-link" onClick={() => { setAsk({ kind: 'remove', id: k.id }); setText(''); }}>Remove</button>}
              {ask?.kind === 'remove' && ask.id === k.id && (
                <div className="bk-actions"><label className="field">Why remove it<input value={text} maxLength={200} onChange={(e) => setText(e.target.value)} autoFocus /></label>
                  <button className="ghost sm danger" disabled={busy || !text.trim()} onClick={() => settle(k.id, 'remove', text)}>Remove payment</button></div>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="bk-row-btns">
        {p?.can.mark && <button className="primary sm" onClick={() => setForm(true)}>Mark a payment</button>}
        {p?.can.mark && m.mobile && (m.state === 'advance' || m.state === 'balance') && <button className="ghost sm" disabled={busy} onClick={askWa}>{m.asked?.[m.state] ? 'Ask again' : 'Ask'} for the {m.state} on WhatsApp</button>}
        {p?.can.nocharge && !ask && (m.nocharge ? <button className="ghost sm" disabled={busy} onClick={() => noCharge(false)}>Charge again</button> : <button className="ghost sm" onClick={() => { setAsk({ kind: 'nocharge' }); setText(''); }}>No charge</button>)}
      </div>
      {ask?.kind === 'nocharge' && (
        <div className="bk-actions"><label className="field">Reason for No charge<input value={text} maxLength={200} onChange={(e) => setText(e.target.value)} autoFocus /></label>
          <button className="ghost sm" disabled={busy || !text.trim()} onClick={() => noCharge(true)}>Make it No charge</button></div>
      )}
      {form && <PayForm x={x} m={m} say={say} close={() => setForm(false)} done={async (r) => { setForm(false); say(`Saved: ${r.after}.`); await load(); changed?.(); }} />}
    </div>
  );
}

function PayForm({ x, m, say, close, done }) {
  const today = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const kind0 = m.advPaid ? 'balance' : 'advance';
  const [f, setF] = useState({ kind: kind0, mode: 'upi', amount: String(kind0 === 'advance' ? m.advance : m.balance || ''), day: today, ref: '', bank: '', receivedBy: '', receipt: '', note: '', cleared: false, dupOk: false });
  const [busy, setBusy] = useState(false);
  const [dup, setDup] = useState(false);
  const set = (key) => (e) => setF((y) => ({ ...y, [key]: e.target.type === 'checkbox' ? e.target.checked : e.target.value }));
  const pick = (key, v) => setF((y) => ({ ...y, [key]: v, ...(key === 'kind' ? { amount: String(v === 'advance' ? m.advance : v === 'full' ? m.total - m.paid : v === 'balance' ? m.balance : m.over || '') } : {}) }));
  const paper = f.mode === 'cheque' || f.mode === 'dd';
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { done(await call('band.pay', { id: x.id, ...f })); } catch (err) { if (/different payment/.test(err.message)) setDup(true); say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <Dialog title={`Mark a payment · ${x.occasion}`} onClose={close}>
      <form className="bk-form" onSubmit={save}>
        <div className="bk-seg" role="radiogroup" aria-label="What is paid">{PAY_KINDS.map(([v, l]) => <label key={v} className={f.kind === v ? 'on' : ''}><input type="radio" name="kind" checked={f.kind === v} onChange={() => pick('kind', v)} />{l}</label>)}</div>
        <div className="bk-seg" role="radiogroup" aria-label="How">{PAY_MODES.map(([v, l]) => <label key={v} className={f.mode === v ? 'on' : ''}><input type="radio" name="mode" checked={f.mode === v} onChange={() => pick('mode', v)} />{l}</label>)}</div>
        <div className="bk-grid">
          <label className="field">Amount (₹)<input inputMode="numeric" required value={f.amount} onChange={set('amount')} /></label>
          <label className="field">{paper ? `${f.mode === 'dd' ? 'DD' : 'Cheque'} date` : 'Day received'}<input type="date" required value={f.day} max={paper ? undefined : today} onChange={set('day')} /></label>
        </div>
        {(f.mode === 'upi' || f.mode === 'bank') && <label className="field">UTR / reference number<input required value={f.ref} maxLength={60} onChange={set('ref')} /></label>}
        {paper && (
          <div className="bk-grid">
            <label className="field">{f.mode === 'dd' ? 'DD' : 'Cheque'} number<input inputMode="numeric" required value={f.ref} maxLength={10} onChange={set('ref')} /></label>
            <label className="field">Bank<input required value={f.bank} maxLength={60} onChange={set('bank')} /></label>
          </div>
        )}
        {f.mode === 'cash' && <label className="field">Received by<input required value={f.receivedBy} maxLength={120} onChange={set('receivedBy')} /></label>}
        {paper && <label className="bk-check"><input type="checkbox" checked={f.cleared} onChange={set('cleared')} /> Already cleared (counts now)</label>}
        <div className="bk-grid">
          <label className="field">Receipt no.<input value={f.receipt} maxLength={40} onChange={set('receipt')} placeholder="Optional" /></label>
          <label className="field">Note<input value={f.note} maxLength={200} onChange={set('note')} placeholder="Optional" /></label>
        </div>
        {dup && <label className="bk-check bk-warn"><input type="checkbox" checked={f.dupOk} onChange={set('dupOk')} /> It is a different payment</label>}
        <button className="primary" disabled={busy}>{busy ? 'Saving…' : 'Save payment'}</button>
      </form>
    </Dialog>
  );
}

const FEE_FIELDS = [['jazzServing', 'Jazz Band · serving'], ['jazzRetired', 'Jazz Band · retired'], ['pipeServing', 'Pipe Band · serving'], ['pipeRetired', 'Pipe Band · retired'], ['jazzAdvance', 'Jazz Band advance'], ['pipeAdvance', 'Pipe Band advance'], ['extra', 'Each hour more']];
function BandFees({ f0, say, reload }) {
  const [f, setF] = useState(() => Object.fromEntries(Object.entries(f0).map(([k2, v]) => [k2, String(v)])));
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await call('band.fees', f); say('Band fees saved.'); await reload(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <form className="bk-wa bk-mods bk-fees" onSubmit={save}>
      <h3>Band fees</h3>
      <p className="muted">The full fee covers the hours included for each day played. Each hour more is charged on top.</p>
      <div className="bk-fee-grid">
        {FEE_FIELDS.map(([key, l]) => <label key={key} className="field">{l} (₹)<input inputMode="numeric" value={f[key]} onChange={(e) => setF((y) => ({ ...y, [key]: e.target.value }))} /></label>)}
        <label className="field">Hours included<input inputMode="numeric" value={f.hours} onChange={(e) => setF((y) => ({ ...y, hours: e.target.value }))} /></label>
      </div>
      <button className="primary sm" disabled={busy}>{busy ? 'Saving…' : 'Save band fees'}</button>
    </form>
  );
}

const ACC_FIELDS = [['accName', 'Account name'], ['accNo', 'Account number'], ['ifsc', 'IFSC'], ['bank', 'Bank and branch'], ['upi', 'UPI ID']];
function BandAccount({ a0, say, reload }) {
  const [a, setA] = useState(a0);
  const [busy, setBusy] = useState(false);
  const save = async (e) => {
    e.preventDefault();
    setBusy(true);
    try { await call('band.account', a); say('Account details saved.'); await reload(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <form className="bk-wa bk-mods bk-fees" onSubmit={save}>
      <h3>Where band payments go</h3>
      <p className="muted">Shown on the payment page the person booking opens from WhatsApp.</p>
      <div className="bk-fee-grid">
        {ACC_FIELDS.map(([key, l]) => <label key={key} className="field">{l}<input value={a[key]} onChange={(e) => setA((y) => ({ ...y, [key]: e.target.value }))} /></label>)}
      </div>
      <button className="primary sm" disabled={busy}>{busy ? 'Saving…' : 'Save account details'}</button>
    </form>
  );
}

// ---------------------------------------------------------------- own web address (Super Admin)
const DOMAIN_STATE = { dns: ['Add the DNS records', 'requested'], verified: ['Verified · being connected', 'bk-pay-check'], main: ['Main address', 'confirmed'] };
function OwnAddress({ say }) {
  const [d, setD] = useState(null);
  const [host, setHost] = useState('');
  const [busy, setBusy] = useState(false);
  const [rm, setRm] = useState(null);
  const load = useCallback(async () => { try { setD(await call('domains')); } catch (e) { say(e.message, true); } }, [say]);
  useEffect(() => { load(); }, [load]);
  const run = async (action, data, ok) => {
    setBusy(true);
    try { setD(await call(action, data)); if (ok) say(ok); setRm(null); return true; } catch (e) { say(e.message, true); return false; } finally { setBusy(false); }
  };
  const copy = (t) => { navigator.clipboard?.writeText(t).then(() => say('Copied.'), () => {}); };
  if (!d) return null;
  return (
    <div className="bk-wa bk-mods bk-own">
      <h3>Own web address</h3>
      <p className="muted">Your unit opens at <b>{d.sub}</b>. You can add your own address too, like booking.yourunit.in. Use a sub-address of your domain: most registrars do not allow a CNAME on the bare domain.</p>
      {d.domains.map((x) => (
        <div key={x.id} className="bk-dom">
          <div className="bk-dom-head"><b>{x.host}</b><span className={`bk-chip ${DOMAIN_STATE[x.state][1]}`}>{DOMAIN_STATE[x.state][0]}</span></div>
          {x.state === 'dns' && (
            <>
              <p className="muted bk-small">Add these two records where your domain is registered, then tap Check now. Tap a value to copy it.</p>
              <table className="bk-dns"><thead><tr><th>Type</th><th>Name</th><th>Value</th></tr></thead><tbody>
                {x.records.map((r) => <tr key={r.type}><td>{r.type}</td><td><code>{r.name}</code></td><td><button type="button" className="bk-copy" onClick={() => copy(r.value)} title="Copy"><code>{r.value}</code></button></td></tr>)}
              </tbody></table>
            </>
          )}
          {x.state === 'verified' && <p className="muted bk-small">The platform team connects it on the hosting and turns on https. Then make it the main address: links in WhatsApp will use it.</p>}
          {x.state === 'main' && <p className="muted bk-small">Links in WhatsApp use this address. {d.sub} still works.</p>}
          <div className="bk-row-btns">
            {x.state === 'dns' && <button className="primary sm" disabled={busy} onClick={() => run('domain.check', { id: x.id }, 'Verified. The platform team will connect it.')}>Check now</button>}
            {x.state === 'verified' && <button className="primary sm" disabled={busy} onClick={() => run('domain.primary', { id: x.id }, `${x.host} is now the main address.`)}>Make it the main address</button>}
            {rm === x.id ? <button className="ghost sm danger" disabled={busy} onClick={() => run('domain.remove', { id: x.id }, 'Address removed.')}>Yes, remove {x.host}</button>
              : <button className="ghost sm danger" disabled={busy} onClick={() => setRm(x.id)}>Remove</button>}
          </div>
        </div>
      ))}
      {d.domains.length < 3 && (
        <form className="bk-wa-line" onSubmit={async (e) => { e.preventDefault(); if (await run('domain.add', { host }, 'Address added. Now add the DNS records.')) setHost(''); }}>
          <label className="field">Add an address<input value={host} onChange={(e) => setHost(e.target.value)} placeholder="booking.yourunit.in" autoCapitalize="none" spellCheck={false} /></label>
          <button className="primary sm" disabled={busy || !host.trim()}>Add</button>
        </form>
      )}
    </div>
  );
}

// ---------------------------------------------------------------- my account (Google sign-in)
const ROLE = { officer: 'Officer', approver: 'Approver', mess: 'Mess staff' };
function MyAccount({ account, onClose, say }) {
  const [google, setGoogle] = useState(account.googleEmail);
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const unlink = async () => {
    setBusy(true);
    try { await call('google.unlink', {}, '/api/auth'); setGoogle(''); setSure(false); say('Google is unlinked. Sign in with the WhatsApp code.'); } catch (e) { say(e.message, true); }
    setBusy(false);
  };
  return (
    <Dialog title="My account" onClose={onClose}>
      <dl className="bk-acct">
        <div><dt>Mobile (WhatsApp)</dt><dd>{account.mobile}</dd></div>
        <div><dt>Role</dt><dd>{account.approverKind === 'super' ? 'Super Admin' : ROLE[account.role] || account.role}</dd></div>
      </dl>
      {(account.googleOn || google) && (
        <div className="bk-google">
          <div className="bk-google-head"><GoogleMark /><b>Google sign-in</b>{google && <span className="bk-chip confirmed">Linked</span>}</div>
          {google ? (
            <>
              <p>{google}</p>
              {sure ? (
                <div className="bk-actions">
                  <button className="primary danger" disabled={busy} onClick={unlink}>{busy ? 'Please wait…' : 'Unlink Google'}</button>
                  <button className="ghost" onClick={() => setSure(false)}>Keep it</button>
                </div>
              ) : <button className="ghost danger" onClick={() => setSure(true)}>Unlink</button>}
              {sure && <p className="muted">You can still sign in with the WhatsApp code, and link Google again later.</p>}
            </>
          ) : (
            <>
              <p className="muted">Link your Google account to sign in with one tap, without waiting for a WhatsApp code.</p>
              {account.googleOn && <a className="primary bk-google-link" href="/api/auth/google?mode=link">Link Google account</a>}
            </>
          )}
        </div>
      )}
    </Dialog>
  );
}

