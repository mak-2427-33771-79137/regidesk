'use client';
// Mess bills: the month's guest bills (mess staff and approvers), one guest's bill, and the mess rates (Settings).
// In-page dialogs and toasts only: no alert(), confirm() or prompt().
import { useCallback, useEffect, useState } from 'react';
import { call, Dialog } from './ui.jsx';

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const FULL = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const short = (day) => `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`;
const monthName = (m) => `${FULL[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shiftMonth = (m, n) => { const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const MEALS = [['B', 'Breakfast'], ['L', 'Lunch'], ['D', 'Dinner'], ['T', 'Tea']];
const MODES = [['cash', 'Cash'], ['upi', 'UPI'], ['card', 'Card'], ['unit', 'Unit account']];
const modeName = (m) => MODES.find(([k]) => k === m)?.[1] || m;

function billState(b) {
  if (b.status === 'paid') return ['Paid', 'paid'];
  if (b.arrived && !b.departed) return ['In the room', 'inroom'];
  return ['Not paid', 'due'];
}

export default function MessBills({ d, unitName, say }) {
  const [month, setMonth] = useState(d.today.slice(0, 7));
  const [view, setView] = useState('officers');
  const [count, setCount] = useState({});
  const counted = useCallback((k, n) => setCount((c) => (c[k] === n ? c : { ...c, [k]: n })), []);
  return (
    <section className="mb">
      <div className="bk-bar mb-bar">
        <h2>Mess bills</h2>
        <div className="mb-month">
          <button className="ghost sm" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <b>{monthName(month)}</b>
          <button className="ghost sm" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
        </div>
        <a className="ghost sm mb-xl" href={`/api/mess/export?month=${month}`} download>Download Excel</a>
      </div>
      <div className="mb-seg" role="tablist">
        <button role="tab" aria-selected={view === 'officers'} className={view === 'officers' ? 'on' : ''} onClick={() => setView('officers')}>Officers{count.officers != null ? ` · ${count.officers}` : ''}</button>
        {d.can.rooms && <button role="tab" aria-selected={view === 'guests'} className={view === 'guests' ? 'on' : ''} onClick={() => setView('guests')}>Guests{count.guests != null ? ` · ${count.guests}` : ''}</button>}
      </div>
      {view === 'officers' ? <OfficersView key={month} month={month} today={d.today} settings={d.can.settings} unitName={unitName} say={say} counted={counted} />
        : <GuestsView key={month} month={month} settings={d.can.settings} unitName={unitName} say={say} counted={counted} />}
    </section>
  );
}

function GuestsView({ month, settings, unitName, say, counted }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const load = useCallback(async () => {
    try { const r = await call('mess.guests', { month }); setData(r); counted('guests', r.bills.length); } catch (e) { say(e.message, true); }
  }, [month, say, counted]);
  useEffect(() => { load(); }, [load]);
  const t = data?.totals;
  return (
    <>
      {data && !data.ratesSet && <p className="banner">The mess rates are not set yet, so bills show only extras. {settings ? 'Set them in Settings › Mess rates.' : 'Ask your CO, 2IC or Super Admin to set them in Settings.'}</p>}
      {t && (
        <div className="mb-tiles">
          <div><span>Billed for {FULL[Number(month.slice(5, 7)) - 1]}</span><b>{inr(t.billed)}</b><small>{data.bills.length} {data.bills.length === 1 ? 'stay' : 'stays'}</small></div>
          <div><span>Paid</span><b className="mb-ok">{inr(t.paid)}</b><small>{t.paidCount} {t.paidCount === 1 ? 'guest' : 'guests'}</small></div>
          <div><span>Still due</span><b className="mb-due">{inr(t.due)}</b><small>{t.dueCount} {t.dueCount === 1 ? 'guest' : 'guests'}</small></div>
          <div><span>In the rooms now</span><b>{t.inRoom}</b><small>running {t.inRoom === 1 ? 'bill' : 'bills'}</small></div>
        </div>
      )}
      <p className="muted mb-note">Each stay gets its own bill: room rent for the nights stayed, meals for each day, and any extras. A guest still in the room shows a running bill.</p>
      {data && (data.bills.length ? (
        <div className="mb-table-box">
          <table className="mb-table">
            <thead><tr><th>Guest</th><th>Room · stay</th><th className="n">Nights</th><th className="n">Room rent</th><th className="n">Meals</th><th className="n">Extras</th><th className="n">Total</th><th>Status</th><th><span className="sr">Open</span></th></tr></thead>
            <tbody>
              {data.bills.map((b) => {
                const [label, cls] = billState(b);
                return (
                  <tr key={b.id}>
                    <td><b>{b.who}</b>{b.unit && <small>{b.unit}</small>}</td>
                    <td>{b.room} · {b.span}</td>
                    <td className="n">{b.nights}</td><td className="n">{inr(b.rent)}</td><td className="n">{inr(b.mealsTotal)}</td>
                    <td className="n">{b.extrasTotal ? inr(b.extrasTotal) : '—'}</td><td className="n"><b>{inr(b.total)}</b></td>
                    <td><span className={`mb-chip ${cls}`}>{label}</span></td>
                    <td><button className="link" onClick={() => setOpen(b.id)}>Open bill</button></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <ul className="mb-cards">
            {data.bills.map((b) => {
              const [label, cls] = billState(b);
              return (
                <li key={b.id}><button onClick={() => setOpen(b.id)}>
                  <span className="mb-card-top"><b>{b.who}</b><b>{inr(b.total)}</b></span>
                  <small>{b.room} · {b.span} · {b.nights} {b.nights === 1 ? 'night' : 'nights'}</small>
                  <span className={`mb-chip ${cls}`}>{label}</span>
                </button></li>
              );
            })}
          </ul>
        </div>
      ) : <p className="bk-none">No guest stays end in {monthName(month)}.</p>)}
      {open && <GuestBillDialog id={open} unitName={unitName} say={say} close={() => setOpen(null)} done={load} />}
    </>
  );
}

/** One guest's bill: change the nights, a day's meals, the extras; mark paid; send or print. */
export function GuestBillDialog({ id, unitName, say, close, done }) {
  const [b, setB] = useState(null);
  const [f, setF] = useState(null);
  const [busy, setBusy] = useState(false);
  const fill = (bill) => { setB(bill); setF({ nights: bill.nights, meals: { ...bill.meals }, extras: bill.extras.map((x) => ({ ...x })), status: bill.status, mode: bill.mode || 'upi' }); };
  useEffect(() => { call('mess.guest', { id }).then((r) => fill(r.bill)).catch((e) => { say(e.message, true); close(); }); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!b || !f) return <Dialog title="Guest bill" onClose={close}><p className="muted">Loading…</p></Dialog>;
  const price = (c) => Number(b.prices[{ B: 'breakfast', L: 'lunch', D: 'dinner', T: 'tea' }[c]]) || 0;
  const dayAmt = (m) => [...m].reduce((s, c) => s + price(c), 0);
  const nights = Number(f.nights) || 0;
  const rent = nights * b.rate;
  const meals = Object.values(f.meals).reduce((s, m) => s + dayAmt(m), 0);
  const extras = f.extras.reduce((s, x) => s + (Number(String(x.amount).replace(/[,\s₹]/g, '')) || 0), 0);
  const total = rent + meals + extras;
  const flip = (day, c) => setF((x) => {
    const m = x.meals[day].includes(c) ? x.meals[day].replace(c, '') : x.meals[day] + c;
    return { ...x, meals: { ...x.meals, [day]: MEALS.map(([k]) => k).filter((k) => m.includes(k)).join('') } };
  });
  const setExtra = (i, key, v) => setF((x) => ({ ...x, extras: x.extras.map((e, j) => (j === i ? { ...e, [key]: v } : e)) }));
  const save = async (over = {}) => {
    setBusy(true);
    try {
      const r = await call('mess.guest.save', { id, nights, meals: f.meals, extras: f.extras, status: f.status, mode: f.mode, ...over });
      fill(r.bill); say(r.bill.status === 'paid' ? `Bill saved: ${inr(r.bill.total)} paid by ${modeName(r.bill.mode)}.` : `Bill saved: ${inr(r.bill.total)}.`); done?.();
    } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const waText = [
    `*${unitName || 'Officers’ Mess'} · Guest room bill*`, `${b.who}${b.room ? ` · ${b.room}` : ''}`, `${b.span} · ${b.nights} ${b.nights === 1 ? 'night' : 'nights'}`, '',
    `Room rent: ${inr(b.rent)}`, `Meals: ${inr(b.mealsTotal)}`, ...(b.extrasTotal ? [`Extras: ${inr(b.extrasTotal)}`] : []), `*Total: ${inr(b.total)}*`,
    b.status === 'paid' ? `Paid by ${modeName(b.mode)}. Thank you.` : '',
  ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
  const changed = nights !== b.nights || JSON.stringify(f.meals) !== JSON.stringify(b.meals) || JSON.stringify(f.extras) !== JSON.stringify(b.extras);
  return (
    <Dialog title={`Guest bill: ${b.who}`} onClose={close}>
      <div className="mb-bill">
        <p className="muted">{[b.unit, b.room, b.span].filter(Boolean).join(' · ')}</p>
        <div className="mb-lines">
          <div className="mb-line">
            <label className="mb-nights">Room rent · <input inputMode="numeric" aria-label="Nights" value={f.nights} onChange={(e) => setF((x) => ({ ...x, nights: e.target.value.replace(/\D/g, '').slice(0, 2) }))} /> {nights === 1 ? 'night' : 'nights'} × {inr(b.rate)}</label>
            <b>{inr(rent)}</b>
          </div>
          <h4>Meals</h4>
          {Object.keys(f.meals).sort().map((day) => (
            <div key={day} className="mb-day">
              <span className="mb-day-name">{short(day)}</span>
              <span className="mb-meals" role="group" aria-label={`Meals on ${short(day)}`}>
                {MEALS.map(([c, name]) => (price(c) > 0 || f.meals[day].includes(c)) && (
                  <button key={c} type="button" aria-pressed={f.meals[day].includes(c)} className={f.meals[day].includes(c) ? 'on' : ''} onClick={() => flip(day, c)} title={`${name} ${inr(price(c))}`}>{name}</button>
                ))}
              </span>
              <span className="mb-amt">{inr(dayAmt(f.meals[day]))}</span>
            </div>
          ))}
          <h4>Extras</h4>
          {f.extras.map((x, i) => (
            <div key={i} className="mb-extra">
              <input aria-label="Extra" placeholder="Laundry" value={x.name} maxLength={60} onChange={(e) => setExtra(i, 'name', e.target.value)} />
              <input aria-label="Amount (₹)" inputMode="numeric" placeholder="₹" value={x.amount} maxLength={7} onChange={(e) => setExtra(i, 'amount', e.target.value)} />
              <button type="button" className="bk-x" aria-label="Remove this extra" onClick={() => setF((y) => ({ ...y, extras: y.extras.filter((_, j) => j !== i) }))}>×</button>
            </div>
          ))}
          <button type="button" className="link mb-add" onClick={() => setF((y) => ({ ...y, extras: [...y.extras, { name: '', amount: '' }] }))}>+ Add an extra</button>
        </div>
        <div className="mb-total"><span>Total</span><b>{inr(total)}</b></div>
        {!b.saved && <p className="banner">Worked out from the stay and today’s rates. Change anything, then save the bill.</p>}
        {b.status === 'paid' && !changed ? (
          <div className="mb-paid">
            <span>Paid by {modeName(b.mode)}{b.by ? ` · ${b.by}` : ''}</span>
            <button type="button" className="link" disabled={busy} onClick={() => { setF((x) => ({ ...x, status: 'unpaid' })); save({ status: 'unpaid' }); }}>Undo</button>
          </div>
        ) : (
          <div className="mb-pay">
            <div className="bk-seg" role="radiogroup" aria-label="How it was paid">
              {MODES.map(([v, l]) => <label key={v} className={f.mode === v ? 'on' : ''}><input type="radio" name="mbmode" checked={f.mode === v} onChange={() => setF((x) => ({ ...x, mode: v }))} />{l}</label>)}
            </div>
            <div className="bk-actions mb-actions">
              <button className="primary" disabled={busy} onClick={() => save({ status: 'paid' })}>{busy ? 'Saving…' : `Paid ${inr(total)} by ${modeName(f.mode)}`}</button>
              <button className="ghost" disabled={busy} onClick={() => save({ status: b.status === 'paid' ? 'paid' : 'unpaid' })}>{b.saved ? 'Save changes' : 'Save, not paid yet'}</button>
            </div>
          </div>
        )}
        {b.saved && !changed && (
          <div className="mb-send">
            {b.mobile && <a className="ghost mb-btn" href={`https://wa.me/91${b.mobile}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noreferrer">Send on WhatsApp</a>}
            <a className="ghost mb-btn" href={`/bill/guest/${b.id}`} target="_blank" rel="noreferrer">Print or save PDF</a>
            <a className="ghost mb-btn" href={`/api/mess/export?guest=${b.id}`} download>Download Excel</a>
          </div>
        )}
        {b.saved && b.rate === 0 && <p className="muted mb-small">This room has no rent set. The CO, 2IC or Super Admin sets it in Settings › Mess rates; then save again with “Use today’s rates”.</p>}
        {b.saved && <button type="button" className="link mb-small" disabled={busy} onClick={() => save({ fresh: true })}>Use today’s rates</button>}
      </div>
    </Dialog>
  );
}

// ---------------------------------------------------------------- officers' monthly bills
const OFF_STATE = { draft: ['Draft', 'draft'], sent: ['Sent', 'sent'], paid: ['Paid', 'paid'] };
const OFF_MODES = [['upi', 'UPI'], ['cash', 'Cash'], ['pay', 'Pay roll'], ['cheque', 'Cheque'], ['bank', 'Bank transfer']];
const offMode = (m) => OFF_MODES.find(([k]) => k === m)?.[1] || m;

function OfficersView({ month, today, settings, unitName, say, counted }) {
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try { const r = await call('mess.officers', { month }); setData(r); counted('officers', r.bills.length); } catch (e) { say(e.message, true); }
  }, [month, say, counted]);
  useEffect(() => { load(); }, [load]);
  const started = month <= today.slice(0, 7);
  const make = async () => {
    setBusy(true);
    try { const r = await call('mess.officers.make', { month }); say(r.made ? `${r.made} ${r.made === 1 ? 'bill' : 'bills'} made as drafts. Check them, then send.` : 'Every officer already has a bill.'); await load(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const sendAll = async () => {
    setBusy(true);
    try { const r = await call('mess.officers.send', { month }); say(`${r.sent} ${r.sent === 1 ? 'bill' : 'bills'} marked sent.`); await load(); } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const t = data?.totals;
  const mon = FULL[Number(month.slice(5, 7)) - 1];
  return (
    <>
      {data && !data.ratesSet && <p className="banner">The daily messing and subscriptions are not set yet. {settings ? 'Set them in Settings › Mess rates before making the bills.' : 'Ask your CO, 2IC or Super Admin to set them in Settings.'}</p>}
      {data && (
        <div className="mb-acts">
          {data.missing.length > 0 && started && <button className="primary sm" disabled={busy} onClick={make}>{data.bills.length ? `Make bills for ${data.missing.length} more` : `Generate ${mon} bills`}</button>}
          {t.drafts > 0 && <button className="ghost sm" disabled={busy} onClick={sendAll}>Mark {t.drafts} {t.drafts === 1 ? 'draft' : 'drafts'} sent</button>}
          {!started && <span className="muted">{monthName(month)} has not started yet.</span>}
        </div>
      )}
      {t && data.bills.length > 0 && (
        <div className="mb-tiles">
          <div><span>Billed for {mon}</span><b>{inr(t.billed)}</b><small>{data.bills.length} {data.bills.length === 1 ? 'officer' : 'officers'}</small></div>
          <div><span>Paid</span><b className="mb-ok">{inr(t.paid)}</b><small>{t.paidCount} {t.paidCount === 1 ? 'officer' : 'officers'}</small></div>
          <div><span>Still due</span><b className="mb-due">{inr(t.due)}</b><small>{t.dueCount} {t.dueCount === 1 ? 'officer' : 'officers'}</small></div>
          <div><span>Not sent yet</span><b>{t.drafts}</b><small>{t.drafts === 1 ? 'draft' : 'drafts'} to check</small></div>
        </div>
      )}
      <p className="muted mb-note">Messing is worked out from the days each officer dined in. Add bar and canteen chits under Extras before you send. A bill you have sent can still be changed until it is paid.</p>
      {data && (data.bills.length ? (
        <div className="mb-table-box">
          <table className="mb-table">
            <thead><tr><th>Officer</th><th className="n">Days in</th><th className="n">Messing</th><th className="n">Extras</th><th className="n">Subscriptions</th><th className="n">Last month due</th><th className="n">Total</th><th>Status</th><th><span className="sr">Open</span></th></tr></thead>
            <tbody>
              {data.bills.map((b) => (
                <tr key={b.id}>
                  <td><b>{b.who}</b></td>
                  <td className="n">{b.dined}</td><td className="n">{inr(b.messing)}</td><td className="n">{b.extrasTotal ? inr(b.extrasTotal) : '—'}</td>
                  <td className="n">{inr(b.subsTotal)}</td><td className="n">{b.brought ? inr(b.brought) : '—'}</td><td className="n"><b>{inr(b.total)}</b></td>
                  <td><span className={`mb-chip ${OFF_STATE[b.status][1]}`}>{OFF_STATE[b.status][0]}</span></td>
                  <td><button className="link" onClick={() => setOpen(b.id)}>Open bill</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <ul className="mb-cards">
            {data.bills.map((b) => (
              <li key={b.id}><button onClick={() => setOpen(b.id)}>
                <span className="mb-card-top"><b>{b.who}</b><b>{inr(b.total)}</b></span>
                <small>{b.dined} days in · extras {inr(b.extrasTotal)}{b.brought ? ` · last month ${inr(b.brought)}` : ''}</small>
                <span className={`mb-chip ${OFF_STATE[b.status][1]}`}>{OFF_STATE[b.status][0]}</span>
              </button></li>
            ))}
          </ul>
        </div>
      ) : <p className="bk-none">{started ? `No bills for ${monthName(month)} yet. Generate them when the month's chits are in.` : 'No bills yet.'}</p>)}
      {data && data.missing.length > 0 && data.bills.length > 0 && <p className="muted mb-small">No bill yet: {data.missing.map((x) => x.who).join(', ')}.</p>}
      {open && <OfficerBillDialog id={open} unitName={unitName} say={say} close={() => setOpen(null)} done={load} />}
    </>
  );
}

const DOW1 = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];
/** One officer's bill: days away (tap a day), extras, then send, mark paid, or print. */
export function OfficerBillDialog({ id, unitName, say, close, done }) {
  const [r, setR] = useState(null);
  const [f, setF] = useState(null);
  const [mode, setMode] = useState('upi');
  const [busy, setBusy] = useState(false);
  const fill = (x) => { setR(x); setF({ away: [...x.bill.away], extras: x.bill.extras.map((e) => ({ ...e })) }); };
  useEffect(() => { call('mess.officer', { id }).then(fill).catch((e) => { say(e.message, true); close(); }); }, [id]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!r || !f) return <Dialog title="Mess bill" onClose={close}><p className="muted">Loading…</p></Dialog>;
  const b = r.bill;
  const first = `${b.month}-01`;
  const lead = new Date(`${first}T12:00:00Z`).getUTCDay();
  const days = Array.from({ length: b.days }, (_, i) => { const dt = new Date(Date.parse(`${first}T00:00:00Z`) + i * 86400e3); return dt.toISOString().slice(0, 10); });
  const dined = b.days - f.away.length;
  const extras = f.extras.reduce((s, x) => s + (Number(String(x.amount).replace(/[,\s₹]/g, '')) || 0), 0);
  const subs = b.subs.reduce((s, x) => s + x.amount, 0);
  const total = dined * b.daily + subs + extras + b.brought;
  const paid = b.status === 'paid';
  const changed = JSON.stringify(f.away) !== JSON.stringify(b.away) || JSON.stringify(f.extras) !== JSON.stringify(b.extras);
  const flip = (day) => !paid && setF((x) => ({ ...x, away: x.away.includes(day) ? x.away.filter((y) => y !== day) : [...x.away, day].sort() }));
  const setExtra = (i, key, v) => setF((x) => ({ ...x, extras: x.extras.map((e, j) => (j === i ? { ...e, [key]: v } : e)) }));
  const save = async (over = {}, msg = 'Bill saved.') => {
    setBusy(true);
    try {
      const lines = paid ? {} : { away: f.away, extras: f.extras };
      const x = await call('mess.officer.save', { id, ...lines, ...over });
      fill({ ...r, bill: { ...x.bill, mobile: b.mobile } }); say(msg); done?.();
    } catch (e) { say(e.message, true); } finally { setBusy(false); }
  };
  const mon = monthName(b.month);
  const waText = [
    `*${unitName || 'Officers’ Mess'} · Mess bill ${mon}*`, b.who, '',
    `Messing: ${dined} days × ${inr(b.daily)} = ${inr(dined * b.daily)}`, ...b.extras.map((x) => `${x.name}: ${inr(x.amount)}`),
    ...b.subs.map((x) => `${x.name}: ${inr(x.amount)}`), ...(b.brought ? [`Last month not paid: ${inr(b.brought)}`] : []),
    `*Total: ${inr(b.total)}*`, r.upi ? `Pay by UPI to ${r.upi} within ${r.dueDays} days.` : '',
  ].filter(Boolean).join('\n');
  return (
    <Dialog title={`Mess bill: ${b.who}`} onClose={close}>
      <div className="mb-bill">
        <p className="muted">{mon} · {dined} of {b.days} days dined in{f.away.length ? ` · away ${f.away.map((x) => Number(x.slice(8))).join(', ')}` : ''}</p>
        <div className="mb-lines">
          <h4>Days dined in {paid ? '' : '(tap a day the officer was away)'}</h4>
          <div className="mb-cal" role="group" aria-label="Days of the month">
            {DOW1.map((x, i) => <span key={`h${i}`} className="mb-cal-h" aria-hidden="true">{x}</span>)}
            {Array.from({ length: lead }, (_, i) => <span key={`e${i}`} />)}
            {days.map((day) => {
              const away = f.away.includes(day);
              return <button key={day} type="button" disabled={paid} aria-pressed={!away} aria-label={`${short(day)}: ${away ? 'away' : 'dined in'}`} className={away ? 'away' : ''} onClick={() => flip(day)}>{Number(day.slice(8))}</button>;
            })}
          </div>
          <div className="mb-line"><span>Messing · {dined} days × {inr(b.daily)}</span><b>{inr(dined * b.daily)}</b></div>
          <h4>Extras</h4>
          {f.extras.map((x, i) => (
            <div key={i} className="mb-extra">
              <input aria-label="Extra" placeholder="Bar chits" value={x.name} maxLength={80} disabled={paid} onChange={(e) => setExtra(i, 'name', e.target.value)} />
              <input aria-label="Amount (₹)" inputMode="numeric" placeholder="₹" value={x.amount} maxLength={7} disabled={paid} onChange={(e) => setExtra(i, 'amount', e.target.value)} />
              {!paid && <button type="button" className="bk-x" aria-label="Remove this extra" onClick={() => setF((y) => ({ ...y, extras: y.extras.filter((_, j) => j !== i) }))}>×</button>}
            </div>
          ))}
          {!paid && <button type="button" className="link mb-add" onClick={() => setF((y) => ({ ...y, extras: [...y.extras, { name: '', amount: '' }] }))}>+ Add an extra</button>}
          {b.subs.length > 0 && <h4>Subscriptions</h4>}
          {b.subs.map((x, i) => <div key={i} className="mb-line"><span>{x.name}</span><span>{inr(x.amount)}</span></div>)}
          {b.brought > 0 && <div className="mb-line"><span>Last month not paid</span><span>{inr(b.brought)}</span></div>}
        </div>
        <div className="mb-total"><span>Total</span><b>{inr(total)}</b></div>
        {paid ? (
          <div className="mb-paid">
            <span>Paid by {offMode(b.mode)}{b.paidBy ? ` · ${b.paidBy}` : ''}</span>
            <button type="button" className="link" disabled={busy} onClick={() => save({ status: 'sent' }, 'Marked not paid.')}>Undo</button>
          </div>
        ) : (
          <div className="mb-pay">
            {changed && <button className="primary" disabled={busy} onClick={() => save({}, 'Bill saved.')}>{busy ? 'Saving…' : 'Save changes'}</button>}
            <div className="bk-seg" role="radiogroup" aria-label="How it was paid">
              {OFF_MODES.map(([v, l]) => <label key={v} className={mode === v ? 'on' : ''}><input type="radio" name="offmode" checked={mode === v} onChange={() => setMode(v)} />{l}</label>)}
            </div>
            <button className={changed ? 'ghost' : 'primary'} disabled={busy} onClick={() => save({ status: 'paid', mode }, `Paid ${inr(total)} by ${offMode(mode)}.`)}>Paid {inr(total)} by {offMode(mode)}</button>
            {b.status === 'draft' && !changed && <button className="ghost" disabled={busy} onClick={() => save({ status: 'sent' }, 'Marked sent.')}>Mark sent</button>}
          </div>
        )}
        {!changed && (
          <div className="mb-send">
            {b.mobile && <a className="ghost mb-btn" href={`https://wa.me/91${b.mobile}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noreferrer" onClick={() => { if (b.status === 'draft') save({ status: 'sent' }, 'Marked sent.'); }}>Send on WhatsApp</a>}
            <a className="ghost mb-btn" href={`/bill/officer/${b.id}`} target="_blank" rel="noreferrer">Print or save PDF</a>
            <a className="ghost mb-btn" href={`/api/mess/export?officer=${b.id}`} download>Download Excel</a>
          </div>
        )}
      </div>
    </Dialog>
  );
}

/** An officer's own mess bills (sent or paid), newest first. */
export function MyMessBills({ say }) {
  const [bills, setBills] = useState(null);
  useEffect(() => { call('mess.mine').then((r) => setBills(r.bills)).catch((e) => say(e.message, true)); }, [say]);
  return (
    <section className="mb">
      <div className="bk-bar"><h2>My mess bills</h2></div>
      {bills && (bills.length ? (
        <div className="mb-table-box"><ul className="mb-cards mb-cards-on">
          {bills.map((b) => (
            <li key={b.id}><a href={`/bill/officer/${b.id}`}>
              <span className="mb-card-top"><b>{monthName(b.month)}</b><b>{inr(b.total)}</b></span>
              <small>{b.dined} days dined in · extras {inr(b.extrasTotal)}</small>
              <span className={`mb-chip ${OFF_STATE[b.status][1]}`}>{b.status === 'paid' ? `Paid by ${offMode(b.mode)}` : 'Not paid'}</span>
            </a></li>
          ))}
        </ul></div>
      ) : <p className="bk-none">No mess bills yet. They show here once the mess sends them.</p>)}
    </section>
  );
}

/** Settings › Mess rates: the CO, 2IC and Super Admin. */
export function MessRates({ r0, rooms, say, reload }) {
  const [f, setF] = useState(() => ({
    ...Object.fromEntries(['daily', 'breakfast', 'lunch', 'dinner', 'tea', 'dueDays'].map((k) => [k, String(r0[k] ?? '')])),
    upi: r0.upi || '', pmc: r0.pmc || '',
    subs: r0.subs.length ? r0.subs.map((s) => ({ name: s.name, amount: String(s.amount) })) : [{ name: 'Mess subscription', amount: '' }],
    rooms: Object.fromEntries(rooms.map((r) => [r.id, String(r0.rooms[r.id] ?? '')])),
  }));
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const save = async (e) => {
    e.preventDefault(); setBusy(true);
    try { await call('mess.rates', f); say('Mess rates saved.'); await reload(); } catch (err) { say(err.message, true); } finally { setBusy(false); }
  };
  return (
    <form className="bk-wa bk-mods bk-fees" onSubmit={save}>
      <h3>Mess rates</h3>
      <p className="muted">Officers: messing is charged for each day an officer dines in, and the subscriptions every month.</p>
      <div className="bk-fee-grid">
        <label className="field">Daily messing (₹)<input inputMode="numeric" value={f.daily} onChange={set('daily')} /></label>
        <label className="field">Pay within (days)<input inputMode="numeric" value={f.dueDays} onChange={set('dueDays')} /></label>
        <label className="field">Mess UPI ID<input value={f.upi} onChange={set('upi')} placeholder="name@bank" maxLength={60} /></label>
        <label className="field">PMC (signs the bills)<input value={f.pmc} onChange={set('pmc')} maxLength={80} /></label>
      </div>
      <div className="bk-fee-grid">
        {f.subs.map((s, i) => (
          <div key={i} className="mb-sub">
            <label className="field">Subscription<input value={s.name} maxLength={60} onChange={(e) => setF((x) => ({ ...x, subs: x.subs.map((y, j) => (j === i ? { ...y, name: e.target.value } : y)) }))} /></label>
            <label className="field">Amount (₹)<input inputMode="numeric" value={s.amount} onChange={(e) => setF((x) => ({ ...x, subs: x.subs.map((y, j) => (j === i ? { ...y, amount: e.target.value } : y)) }))} /></label>
          </div>
        ))}
      </div>
      <button type="button" className="link mb-add" onClick={() => setF((x) => ({ ...x, subs: [...x.subs, { name: '', amount: '' }] }))}>+ Add a subscription</button>
      <p className="muted">Guests: room rent is per night, set for each room. Meals are charged for each day of the stay.</p>
      <div className="bk-fee-grid">
        {rooms.map((r) => <label key={r.id} className="field">{r.name} · per night (₹)<input inputMode="numeric" value={f.rooms[r.id] ?? ''} onChange={(e) => setF((x) => ({ ...x, rooms: { ...x.rooms, [r.id]: e.target.value } }))} /></label>)}
        {MEALS.map(([c, name]) => { const k = name.toLowerCase(); return <label key={c} className="field">{name} (₹)<input inputMode="numeric" value={f[k]} onChange={set(k)} /></label>; })}
      </div>
      <button className="primary sm" disabled={busy}>{busy ? 'Saving…' : 'Save mess rates'}</button>
    </form>
  );
}

