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
  const [data, setData] = useState(null);
  const [open, setOpen] = useState(null);
  const load = useCallback(async (m) => {
    try { setData(await call('mess.guests', { month: m })); } catch (e) { say(e.message, true); }
  }, [say]);
  useEffect(() => { load(month); }, [month, load]);
  const t = data?.totals;
  return (
    <section className="mb">
      <div className="bk-bar mb-bar">
        <h2>Mess bills</h2>
        <div className="mb-month">
          <button className="ghost sm" aria-label="Previous month" onClick={() => setMonth(shiftMonth(month, -1))}>‹</button>
          <b>{monthName(month)}</b>
          <button className="ghost sm" aria-label="Next month" onClick={() => setMonth(shiftMonth(month, 1))}>›</button>
        </div>
      </div>
      <div className="mb-seg" role="tablist"><button role="tab" aria-selected="true" className="on">Guests{data ? ` · ${data.bills.length}` : ''}</button></div>
      {data && !data.ratesSet && <p className="banner">The mess rates are not set yet, so bills show only extras. {d.can.settings ? 'Set them in Settings › Mess rates.' : 'Ask your CO, 2IC or Super Admin to set them in Settings.'}</p>}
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
      {open && <GuestBillDialog id={open} unitName={unitName} say={say} close={() => setOpen(null)} done={() => load(month)} />}
    </section>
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
          </div>
        )}
        {b.saved && b.rate === 0 && <p className="muted mb-small">This room has no rent set. The CO, 2IC or Super Admin sets it in Settings › Mess rates; then save again with “Use today’s rates”.</p>}
        {b.saved && <button type="button" className="link mb-small" disabled={busy} onClick={() => save({ fresh: true })}>Use today’s rates</button>}
      </div>
    </Dialog>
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

