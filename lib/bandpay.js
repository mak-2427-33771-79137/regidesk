// Band fees and payments for one unit, as Forefirst Booking does them (kainlee lib/booking/bandfee.js, bandpay.js
// and app/api/booking/paymark), made per unit: every query goes through bk().
//   Fees: the unit's own rates (Settings › Band fees): the full fee for a serving or a retired officer covers the
//   hours included (2); each hour more is charged extra. The advance books the date.
//   Total: from the hours played (one figure per day, entered by the band staff) when given; until then from the
//   hours included. A No charge booking costs nothing.
//   Payments: the PRI clerk, the CO, 2IC and Super Admin mark the advance, the balance, the full amount or a refund,
//   paid by UPI, bank transfer, cash, cheque or DD. A cheque or DD counts only once it has cleared. Every mark is
//   kept in bk_band_pays; a wrong one is removed (kept, struck out), never deleted.
//   A UTR already marked is stopped unless the person says it is a different payment.
// The WhatsApp asking for the money, and the page where the screenshot is uploaded: lib/bandlink.js.
import { db } from './db.js';
import { bk, bkInsert } from './unit.js';
import { unitJson, setUnitSetting } from './settings.js';
import { fullName, UserError } from './util.js';
import { istDay, isDay, isCommand, isApprover, log } from './booking.js';
import { perfDays, BAND_NAME, unitBands } from './bands.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const num = (v) => Number(v || 0) || 0;
export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;

// ---------------------------------------------------------------- fees
export const FEE_DEFAULT = { jazzServing: 20000, jazzRetired: 30000, pipeServing: 20000, pipeRetired: 30000, jazzAdvance: 5000, pipeAdvance: 5000, hours: 2, extra: 5000 };
const FEE_KEYS = Object.keys(FEE_DEFAULT);

/** The unit's band fees (cached with the unit's settings: no query). */
export async function bandFees(unit) {
  const f = await unitJson(unit, 'band_fee', {});
  return Object.fromEntries(FEE_KEYS.map((key) => [key, Number.isFinite(Number(f[key])) && f[key] !== '' && f[key] != null ? Number(f[key]) : FEE_DEFAULT[key]]));
}

/** Change the band fees: the CO, 2IC and Super Admin. Whole rupees; hours included 1 to 12. */
export async function saveBandFees(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change the band fees.', 403);
  const was = await bandFees(unit);
  const next = {};
  for (const key of FEE_KEYS) {
    const raw = String(b[key] ?? was[key]).replace(/[,\s₹]/g, '');
    if (key === 'hours') {
      if (!/^\d{1,2}$/.test(raw) || Number(raw) < 1 || Number(raw) > 12) bad('The hours included must be between 1 and 12.');
    } else if (!/^\d{1,7}$/.test(raw)) bad('Enter each fee in whole rupees.');
    next[key] = Number(raw);
  }
  for (const band of ['jazz', 'pipe']) if (next[`${band}Advance`] > Math.min(next[`${band}Serving`], next[`${band}Retired`])) bad(`The ${BAND_NAME[band]} advance cannot be more than its full fee.`);
  await setUnitSetting(unit, 'band_fee', next);
  const k = await db();
  await log(k, unit, u, 'band.fees', `Band fees: Jazz ${inr(next.jazzServing)} / ${inr(next.jazzRetired)}, Pipe ${inr(next.pipeServing)} / ${inr(next.pipeRetired)}, advance ${inr(next.jazzAdvance)} / ${inr(next.pipeAdvance)}, ${next.hours} h included, ${inr(next.extra)} an hour more`);
  return { ok: true, fees: next };
}

const fullFee = (f, band, cat) => num(f[`${band === 'pipe' ? 'pipe' : 'jazz'}${cat === 'retired' ? 'Retired' : 'Serving'}`]);
const advanceOf = (f, band) => num(f[`${band === 'pipe' ? 'pipe' : 'jazz'}Advance`]);
const parseArr = (t) => { try { const a = JSON.parse(t || 'null'); return Array.isArray(a) ? a : null; } catch { return null; } };

/**
 * The money of one band booking (a bk_bands row). Each day played is charged the full fee plus the extra-hour
 * rate for each hour over the hours included. A day with no hours entered counts at the hours included.
 * Returns { full, advance, included, rate, perDay, played, complete, total, paid, balance, over, advPaid, balPaid,
 * refund, nocharge, known } (known: the category is set, so the fee is known).
 */
export function bandMoney(r, f) {
  const included = num(f.hours) || 2;
  const rate = num(f.extra);
  const full = fullFee(f, r.band, r.category);
  const days = perfDays(r.start_at, r.end_at, !!r.time_tbc);
  const h = parseArr(r.perf_hours) || [];
  const perDay = days.map((d, i) => {
    const hours = h[i] == null ? included : Math.max(1, Math.ceil(num(h[i])));
    return { day: d.day, hours, entered: h[i] != null, amount: full + Math.max(0, hours - included) * rate };
  });
  const nocharge = !!r.nocharge;
  const total = nocharge ? 0 : perDay.reduce((a, d) => a + d.amount, 0);
  const advPaid = r.pay_status === 'received' ? num(r.pay_credit_amount ?? r.pay_amount) : 0;
  const balPaid = r.bal_status === 'received' ? num(r.bal_amount) : 0;
  const refund = num(r.refund_amount);
  const paid = advPaid + balPaid - refund;
  return {
    full, advance: nocharge ? 0 : advanceOf(f, r.band), included, rate, perDay, played: perDay.reduce((a, d) => a + d.hours, 0),
    complete: perDay.every((d) => d.entered), total, paid, advPaid, balPaid, refund, nocharge, known: !!r.category || nocharge,
    balance: Math.max(0, total - paid), over: Math.max(0, paid - total),
  };
}

// ---------------------------------------------------------------- who
/** The PRI clerk, the CO, 2IC and Super Admin mark band payments; approvers see the money. */
export const mayPay = (u) => u?.role === 'pri' || isCommand(u);
export const seesMoney = (u) => mayPay(u) || isApprover(u);
const isBoss = (u) => u?.role === 'approver' && ['co', 'super'].includes(u.approver_kind);

/** What the booking screen shows of the money: null for people who do not see it. */
export function moneyOut(r, f, u) {
  if (!seesMoney(u) || r.status !== 'confirmed') return null;
  const m = bandMoney(r, f);
  const state = m.nocharge ? 'nocharge' : !m.known ? 'unknown' : m.over ? 'over' : !m.balance ? 'paid' : m.advPaid ? 'balance' : 'advance';
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  // screenshots the person booking uploaded on the booking's page, still to be checked and marked
  const side = m.advPaid ? 'balance' : 'advance';
  const shot = (side === 'balance' ? r.bal_status : r.pay_status) === 'uploaded';
  return {
    ...m, state, check: !m.nocharge && (state === 'advance' || state === 'balance') && shot,
    shots: {
      advance: r.pay_file || r.pay_file_gone ? { at: iso(r.pay_uploaded_at), ref: r.pay_ref || '', gone: !r.pay_file } : null,
      balance: r.bal_file || r.bal_file_gone ? { at: iso(r.bal_uploaded_at), ref: r.bal_ref || '', gone: !r.bal_file } : null,
    },
    asked: { advance: iso(r.pay_asked_at), balance: iso(r.bal_asked_at) }, mobile: !!r.contact_mobile,
  };
}

// ---------------------------------------------------------------- marks
export const PAY_KINDS = ['advance', 'balance', 'full', 'refund'];
export const PAY_MODES = ['upi', 'bank', 'cash', 'cheque', 'dd'];
export const MODE_NAME = { upi: 'UPI', bank: 'Bank transfer', cash: 'Cash', cheque: 'Cheque', dd: 'DD' };
export const KIND_NAME = { advance: 'Advance', balance: 'Balance', full: 'Full amount', refund: 'Refund' };
export const normRef = (v) => String(v || '').toUpperCase().replace(/[\s\-/]/g, '');

/** Where a mark is counted: a full amount pays the advance first if it is not in yet, else the balance. */
const appliesTo = (row, kind) => (kind === 'refund' ? 'refund' : kind === 'advance' || (kind === 'full' && row.pay_status !== 'received') ? 'advance' : 'balance');

async function applyPay(k, unit, row, p, byName, f) {
  const side = appliesTo(row, p.kind);
  const q = () => bk(k, 'bk_bands', unit).where({ id: row.id });
  if (side === 'refund') await q().update({ refund_amount: num(row.refund_amount) + p.amount });
  else if (side === 'advance') {
    const was = row.pay_status === 'received' ? num(row.pay_credit_amount ?? row.pay_amount) : 0;
    await q().update({ pay_status: 'received', pay_amount: row.pay_amount ?? advanceOf(f, row.band), pay_credit_amount: was + p.amount, pay_credit_day: p.day, pay_utr: p.ref || row.pay_utr || null, pay_checked_by: byName, pay_checked_at: new Date() });
  } else {
    const was = row.bal_status === 'received' ? num(row.bal_amount) : 0;
    await q().update({ bal_status: 'received', bal_amount: was + p.amount, bal_checked_by: byName, bal_checked_at: new Date() });
  }
  return side;
}

async function unapplyPay(k, unit, row, p) {
  const q = () => bk(k, 'bk_bands', unit).where({ id: row.id });
  if (p.applied === 'refund') await q().update({ refund_amount: Math.max(0, num(row.refund_amount) - p.amount) });
  else if (p.applied === 'advance') {
    const left = Math.max(0, num(row.pay_credit_amount ?? row.pay_amount) - p.amount);
    await q().update(left ? { pay_credit_amount: left } : { pay_status: row.pay_file ? 'uploaded' : row.pay_asked_at ? 'asked' : null, pay_credit_amount: null, pay_credit_day: null, pay_checked_by: null, pay_checked_at: null });
  } else if (p.applied === 'balance') {
    const left = Math.max(0, num(row.bal_amount) - p.amount);
    await q().update(left ? { bal_amount: left } : { bal_status: row.bal_file ? 'uploaded' : row.bal_asked_at ? 'asked' : null, bal_amount: null });
  }
}

const dayStr = (d) => (d ? (typeof d === 'string' ? d.slice(0, 10) : new Date(d).toISOString().slice(0, 10)) : null);
const payOut = (p) => ({
  id: p.id, kind: p.kind, kindName: KIND_NAME[p.kind], applied: p.applied || null, mode: p.mode, modeName: MODE_NAME[p.mode] || p.mode,
  amount: p.amount, day: dayStr(p.day), ref: p.ref || '', bank: p.bank || '', receivedBy: p.received_by || '', receipt: p.receipt || '',
  status: p.status, note: p.note || '', by: p.by_name, at: new Date(p.created_at).toISOString(), clearedBy: p.cleared_by || '',
});

async function bandRow(k, unit, id) {
  const row = await bk(k, 'bk_bands', unit).where({ id: int(id) }).first();
  if (!row || row.status !== 'confirmed') bad('Band booking not found.', 404);
  if (!(await unitBands(unit)).includes(row.band)) bad(`The ${BAND_NAME[row.band]} is not available for your unit.`, 403);
  return row;
}

/** One booking's money and its marks, newest first. Two indexed queries. */
export async function bandPays(unit, u, b) {
  if (!seesMoney(u)) bad('Only the PRI clerk and approvers see band payments.', 403);
  const k = await db();
  const row = await bandRow(k, unit, b.id);
  const f = await bandFees(unit);
  const marks = await bk(k, 'bk_band_pays', unit).where({ band_id: row.id }).orderBy('id', 'desc').limit(100);
  return { money: moneyOut(row, f, u), marks: marks.map(payOut), can: { mark: mayPay(u), nocharge: isBoss(u) } };
}

/**
 * Mark a payment. b: { id, kind, mode, amount, day, ref, bank, receivedBy, receipt, cleared (cheque / DD already
 * cleared), note, dupOk }. Returns the money after it.
 */
export async function markPay(unit, u, b) {
  if (!mayPay(u)) bad('Only the PRI clerk, the CO, 2IC and Super Admin can mark band payments.', 403);
  const k = await db();
  const row = await bandRow(k, unit, b.id);
  const kind = PAY_KINDS.includes(b.kind) ? b.kind : bad('Choose what is paid.');
  const mode = PAY_MODES.includes(b.mode) ? b.mode : bad('Choose how it was paid.');
  const raw = String(b.amount ?? '').replace(/[,\s₹]/g, '');
  if (!/^\d{1,7}$/.test(raw) || Number(raw) < 1) bad('Enter the amount in whole rupees.');
  const amount = Number(raw);
  const paper = mode === 'cheque' || mode === 'dd';
  const day = String(b.day || '');
  if (!isDay(day)) bad(paper ? `Choose the ${MODE_NAME[mode]} date.` : 'Choose the day it was received.');
  if (!paper && day > istDay()) bad('The day received cannot be in the future.');
  const ref = str(b.ref, 60).replace(/[^\w\- /]/g, '');
  const bank = str(b.bank, 60);
  const receivedBy = str(b.receivedBy, 120);
  if ((mode === 'upi' || mode === 'bank') && normRef(ref).length < 4) bad('Enter the UTR / reference number.');
  if (paper && !/^\d{4,10}$/.test(ref)) bad(`Enter the ${MODE_NAME[mode]} number (digits only).`);
  if (paper && bank.length < 2) bad('Enter the bank.');
  if (mode === 'cash' && receivedBy.length < 3) bad('Enter who received the cash.');
  const f = await bandFees(unit);
  if (kind === 'refund' && amount > bandMoney(row, f).paid) bad(`The refund cannot be more than what was paid (${inr(bandMoney(row, f).paid)}).`);
  // the same UTR must not be counted twice in the unit (index unit_id, ref_norm)
  const norm = normRef(ref);
  if ((mode === 'upi' || mode === 'bank') && kind !== 'refund' && !b.dupOk) {
    const used = await bk(k, 'bk_band_pays', unit).where({ ref_norm: norm }).whereNotIn('status', ['bounced', 'removed']).limit(5);
    if (used.length) {
      const rows = await bk(k, 'bk_bands', unit).whereIn('id', used.map((x) => x.band_id)).select('id', 'band', 'occasion');
      const name = (id) => { const r = rows.find((x) => x.id === id); return r ? `${BAND_NAME[r.band]} · ${r.occasion}` : 'a band booking'; };
      bad(`This UTR is already marked: ${used.map((x) => `${name(x.band_id)} (${KIND_NAME[x.kind].toLowerCase()} ${inr(x.amount)}, by ${x.by_name})`).join('; ')}. If it really is a different payment, tick “It is a different payment” and save again.`, 409);
    }
  }
  const status = paper && !b.cleared ? 'pending' : 'received';
  const by = fullName(u);
  const [id] = await bkInsert(k, 'bk_band_pays', unit, {
    band_id: row.id, kind, mode, amount, day, ref: ref || null, ref_norm: norm || null, bank: bank || null, received_by: receivedBy || null,
    receipt: str(b.receipt, 40) || null, status, note: str(b.note, 200) || null, by_name: by, created_at: new Date(),
  });
  if (status === 'received') {
    const side = await applyPay(k, unit, row, { kind, amount, day, ref }, by, f);
    await bk(k, 'bk_band_pays', unit).where({ id }).update({ applied: side });
  }
  const fresh = await bk(k, 'bk_bands', unit).where({ id: row.id }).first();
  const m = bandMoney(fresh, f);
  const what = `${KIND_NAME[kind]} ${inr(amount)} · ${MODE_NAME[mode]}${ref ? ` ${ref}` : ''}${bank ? ` (${bank})` : ''}`;
  const after = status === 'pending' ? `${MODE_NAME[mode]} received · to clear` : kind === 'refund' ? 'returned' : m.balance ? `balance ${inr(m.balance)}` : m.over ? `${inr(m.over)} to return` : 'paid in full';
  await log(k, unit, u, status === 'pending' ? 'band.pay.cheque' : kind === 'refund' ? 'band.pay.refund' : 'band.pay', `${BAND_NAME[row.band]} · ${row.occasion}: ${what} on ${day} · ${after}`);
  return { ok: true, id, status, after, money: moneyOut(fresh, f, u) };
}

/** A cheque or DD: cleared (now counted) or bounced (never counted). Or a wrong mark removed (taken back off). */
export async function settlePay(unit, u, b) {
  if (!mayPay(u)) bad('Only the PRI clerk, the CO, 2IC and Super Admin can change band payments.', 403);
  const k = await db();
  const p = await bk(k, 'bk_band_pays', unit).where({ id: int(b.payId) }).first();
  if (!p) bad('Payment not found.', 404);
  const row = await bandRow(k, unit, p.band_id);
  const f = await bandFees(unit);
  const by = fullName(u);
  const what = `${KIND_NAME[p.kind]} ${inr(p.amount)} · ${MODE_NAME[p.mode]}${p.ref ? ` ${p.ref}` : ''}`;
  if (b.outcome === 'cleared' || b.outcome === 'bounced') {
    if (p.status !== 'pending') bad('Only a cheque or DD still to clear can be marked cleared or bounced.', 409);
    const n = await bk(k, 'bk_band_pays', unit).where({ id: p.id, status: 'pending' }).update({ status: b.outcome === 'cleared' ? 'received' : 'bounced', cleared_by: by, cleared_at: new Date() });
    if (!n) bad('Someone has just changed this payment.', 409);
    if (b.outcome === 'cleared') {
      const side = await applyPay(k, unit, row, { kind: p.kind, amount: p.amount, day: istDay(), ref: p.ref }, by, f);
      await bk(k, 'bk_band_pays', unit).where({ id: p.id }).update({ applied: side });
    }
    await log(k, unit, u, b.outcome === 'cleared' ? 'band.pay.cleared' : 'band.pay.bounced', `${BAND_NAME[row.band]} · ${row.occasion}: ${what} ${b.outcome}`);
  } else if (b.outcome === 'remove') {
    if (['removed', 'bounced'].includes(p.status)) bad('This payment is not counted.', 409);
    const reason = str(b.reason, 200);
    if (!reason) bad('Give a reason for removing the payment.');
    const n = await bk(k, 'bk_band_pays', unit).where({ id: p.id }).whereNotIn('status', ['removed', 'bounced']).update({ status: 'removed', note: `${p.note ? `${p.note} · ` : ''}Removed by ${by}: ${reason}`.slice(0, 200), cleared_by: by, cleared_at: new Date() });
    if (!n) bad('Someone has just changed this payment.', 409);
    if (p.status === 'received') await unapplyPay(k, unit, row, p);
    await log(k, unit, u, 'band.pay.remove', `${BAND_NAME[row.band]} · ${row.occasion}: ${what} removed · ${reason}`);
  } else bad('Choose what happened.');
  const fresh = await bk(k, 'bk_bands', unit).where({ id: row.id }).first();
  return { ok: true, money: moneyOut(fresh, f, u) };
}

/** No charge (the CO or Super Admin, with a reason), or back to charged. */
export async function setNoCharge(unit, u, b) {
  if (!isBoss(u)) bad('Only the CO or the Super Admin can make a band booking No charge.', 403);
  const k = await db();
  const row = await bandRow(k, unit, b.id);
  const on = !!b.on;
  const note = str(b.note, 200);
  if (on && !note) bad('Give the reason for No charge.');
  await bk(k, 'bk_bands', unit).where({ id: row.id }).update({ nocharge: on, nocharge_note: on ? note : null, nocharge_by: fullName(u), nocharge_at: new Date() });
  await log(k, unit, u, on ? 'band.nocharge' : 'band.charge', `${BAND_NAME[row.band]} · ${row.occasion}: ${on ? `No charge · ${note}` : 'charged again'}`);
  const fresh = await bk(k, 'bk_bands', unit).where({ id: row.id }).first();
  return { ok: true, money: moneyOut(fresh, await bandFees(unit), u) };
}
