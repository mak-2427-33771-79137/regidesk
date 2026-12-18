// Officers' monthly mess bills (bk_mess_bills): one a month for each officer of the unit.
//   Made: mess staff or an approver presses "Generate bills" for a month. Each officer (role officer or approver,
//   active) without a bill that month gets a draft: messing for every day of the month at today's daily rate, the
//   subscriptions, and last month's bill if it is not paid. Bills already made are left as they are.
//   Changed: the days the officer did not dine in, and extras (bar and canteen chits, guest meals). Messing is the
//   days dined in × the rate the bill was made with, so a later rate change leaves it alone.
//   Sent: marked when the bill goes to the officer (WhatsApp from the phone, or printed). Paid: marked with how.
//   Mess staff and approvers do all of this; an officer sees their own bills.
import { db } from './db.js';
import { bk, bkInsert } from './unit.js';
import { fullName, UserError } from './util.js';
import { istDay, addDays, log } from './booking.js';
import { messRates, mayBill, monthSpan, inr } from './messbill.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const parse = (t, f) => { try { const v = JSON.parse(t || 'null'); return v ?? f; } catch { return f; } };
const rupees = (v, what) => {
  const raw = String(v ?? '').replace(/[,\s₹]/g, '');
  if (raw === '') return 0;
  if (!/^\d{1,6}$/.test(raw)) bad(`Enter ${what} in whole rupees.`);
  return Number(raw);
};
const PAY_MODES = ['cash', 'upi', 'pay', 'cheque', 'bank'];
const BILLED_ROLES = ['officer', 'approver'];

export const daysIn = (month) => { monthSpan(month); const [y, m] = month.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); };
const prevMonth = (month) => { const [y, m] = month.split('-').map(Number); return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`; };

/** A bill's money from its parts. */
export function officerTotal({ days, away, daily, subs, extras, brought }) {
  const dined = Math.max(0, days - away.length);
  const messing = dined * daily;
  const subsTotal = subs.reduce((s, x) => s + x.amount, 0);
  const extrasTotal = extras.reduce((s, x) => s + x.amount, 0);
  return { dined, messing, subsTotal, extrasTotal, total: messing + subsTotal + extrasTotal + brought };
}

export function officerOut(r) {
  const parts = { days: r.days, away: parse(r.away, []), daily: r.daily, subs: parse(r.subs, []), extras: parse(r.extras, []), brought: r.brought };
  const t = officerTotal(parts);
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  return {
    id: r.id, userId: r.user_id, month: r.month, who: r.who, ...parts, ...t,
    status: r.status, mode: r.mode || '', sentAt: iso(r.sent_at), paidAt: iso(r.paid_at), paidBy: r.paid_by || '',
    madeBy: r.made_by || '', madeAt: iso(r.made_at), changedBy: r.changed_by || '', updatedAt: iso(r.updated_at),
  };
}

const billedPeople = (k, unit) => bk(k, 'bk_users', unit).where({ status: 'active' }).whereIn('role', BILLED_ROLES).orderBy('name');

/**
 * The officers' bills of a month, and the officers who have none yet. Mess staff and approvers.
 * Two queries: the bills by (unit_id, month), the officers by (unit_id, status, role).
 */
export async function monthOfficers(unit, u, b) {
  if (!mayBill(u)) bad('Only mess staff and approvers can see the bills.', 403);
  const month = b.month || istDay().slice(0, 7);
  monthSpan(month);
  const k = await db();
  const rows = await bk(k, 'bk_mess_bills', unit).where({ month }).orderBy('who');
  const people = await billedPeople(k, unit);
  const have = new Set(rows.map((r) => r.user_id));
  const mobile = new Map(people.map((p) => [p.id, p.mobile]));
  const bills = rows.map((r) => ({ ...officerOut(r), mobile: mobile.get(r.user_id) || '' }));
  const sum = (f) => bills.filter(f).reduce((s, x) => s + x.total, 0);
  const rates = await messRates(unit);
  return {
    month, bills,
    missing: people.filter((p) => !have.has(p.id)).map((p) => ({ id: p.id, who: fullName(p) })),
    totals: {
      billed: sum(() => true), paid: sum((x) => x.status === 'paid'), due: sum((x) => x.status !== 'paid'),
      paidCount: bills.filter((x) => x.status === 'paid').length, dueCount: bills.filter((x) => x.status !== 'paid').length,
      drafts: bills.filter((x) => x.status === 'draft').length,
    },
    ratesSet: rates.daily > 0 || rates.subs.length > 0,
  };
}

/**
 * Make the month's bills: a draft for each officer who has none. Only a month that has started.
 * Queries: the officers, the month's bills, last month's unpaid bills, one insert, the log.
 */
export async function generateOfficerBills(unit, u, b) {
  if (!mayBill(u)) bad('Only mess staff and approvers can make the bills.', 403);
  const month = String(b.month || '');
  monthSpan(month);
  if (month > istDay().slice(0, 7)) bad('That month has not started yet.');
  const k = await db();
  const rates = await messRates(unit);
  const people = await billedPeople(k, unit);
  const have = new Set((await bk(k, 'bk_mess_bills', unit).where({ month }).select('user_id')).map((r) => r.user_id));
  const todo = people.filter((p) => !have.has(p.id));
  if (!todo.length) return { made: 0 };
  const prev = await bk(k, 'bk_mess_bills', unit).where({ month: prevMonth(month) }).whereNot({ status: 'paid' }).select('user_id', 'total');
  const owed = new Map(prev.map((r) => [r.user_id, r.total]));
  const days = daysIn(month);
  const now = new Date();
  const subs = rates.subs.map((s) => ({ name: s.name, amount: s.amount }));
  const rows = todo.map((p) => {
    const parts = { days, away: [], daily: rates.daily, subs, extras: [], brought: owed.get(p.id) || 0 };
    return {
      user_id: p.id, month, who: fullName(p), days, away: '[]', daily: rates.daily, subs: JSON.stringify(subs), extras: '[]',
      brought: parts.brought, total: officerTotal(parts).total, status: 'draft', made_by: fullName(u), made_at: now, updated_at: now,
    };
  });
  try {
    await bkInsert(k, 'bk_mess_bills', unit, rows);
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') bad('Someone else made these bills just now. Look again.', 409);
    throw e;
  }
  await log(k, unit, u, 'mess.officers', `${month}: ${rows.length} officers' bills made`);
  return { made: rows.length };
}

async function billRow(k, unit, id) {
  const r = await bk(k, 'bk_mess_bills', unit).where({ id: int(id) }).first();
  if (!r) bad('Bill not found.', 404);
  return r;
}

/** One bill: mess staff and approvers, or the officer it is for. One query. */
export async function officerBill(unit, u, b) {
  const k = await db();
  const r = await billRow(k, unit, b.id);
  if (!mayBill(u) && r.user_id !== u.id) bad('Bill not found.', 404);
  const rates = await messRates(unit);
  const who = mayBill(u) ? await bk(k, 'bk_users', unit).where({ id: r.user_id }).first('mobile') : null;
  return { bill: { ...officerOut(r), mobile: who?.mobile || '' }, upi: rates.upi, pmc: rates.pmc, dueDays: rates.dueDays };
}

/**
 * Change a bill: the days away, extras, and its state (draft, sent, paid with how, or back to not paid).
 * Mess staff and approvers. A paid bill's lines are not changed: mark it not paid first.
 */
export async function saveOfficerBill(unit, u, b) {
  if (!mayBill(u)) bad('Only mess staff and approvers can change the bills.', 403);
  const k = await db();
  const r = await billRow(k, unit, b.id);
  const set = { changed_by: fullName(u), updated_at: new Date() };
  const lines = b.away != null || b.extras != null;
  if (lines && r.status === 'paid') bad('This bill is paid. Mark it not paid before changing it.', 409);
  const parts = { days: r.days, away: parse(r.away, []), daily: r.daily, subs: parse(r.subs, []), extras: parse(r.extras, []), brought: r.brought };
  if (b.away != null) {
    const first = `${r.month}-01`;
    const days = new Set(Array.from({ length: r.days }, (_, i) => addDays(first, i)));
    const away = [...new Set((Array.isArray(b.away) ? b.away : []).map(String))].sort();
    if (away.some((d) => !days.has(d))) bad('A day away is outside the month.');
    parts.away = away;
    set.away = JSON.stringify(away);
  }
  if (b.extras != null) {
    const extras = [];
    for (const x of (Array.isArray(b.extras) ? b.extras : []).slice(0, 40)) {
      const name = str(x?.name, 80);
      if (!name && !x?.amount) continue;
      if (!name) bad('Give each extra a name.');
      extras.push({ name, amount: rupees(x.amount, `the ${name} amount`) });
    }
    parts.extras = extras;
    set.extras = JSON.stringify(extras);
  }
  set.total = officerTotal(parts).total;
  let what = 'changed';
  if (b.status != null) {
    if (!['draft', 'sent', 'paid'].includes(b.status)) bad('Unknown bill state.');
    if (b.status === 'paid') {
      const mode = String(b.mode || '');
      if (!PAY_MODES.includes(mode)) bad('Choose how it was paid.');
      Object.assign(set, { status: 'paid', mode, paid_at: r.paid_at || new Date(), paid_by: fullName(u), sent_at: r.sent_at || new Date() });
      what = `paid (${mode})`;
    } else {
      Object.assign(set, { status: b.status, mode: null, paid_at: null, paid_by: null });
      if (b.status === 'sent') { set.sent_at = r.sent_at || new Date(); what = 'sent'; } else what = r.status === 'paid' ? 'not paid' : 'draft';
    }
  }
  await bk(k, 'bk_mess_bills', unit).where({ id: r.id }).update(set);
  await log(k, unit, u, 'mess.officer', `${r.who} · ${r.month} · ${inr(set.total)} · ${what}`);
  return { bill: officerOut(await billRow(k, unit, r.id)) };
}

/** Mark every draft of the month sent (after printing or sending them all). */
export async function sendOfficerBills(unit, u, b) {
  if (!mayBill(u)) bad('Only mess staff and approvers can send the bills.', 403);
  const month = String(b.month || '');
  monthSpan(month);
  const k = await db();
  const n = await bk(k, 'bk_mess_bills', unit).where({ month, status: 'draft' }).update({ status: 'sent', sent_at: new Date(), changed_by: fullName(u), updated_at: new Date() });
  if (n) await log(k, unit, u, 'mess.officers', `${month}: ${n} bills marked sent`);
  return { sent: n };
}

/** An officer's own bills, newest first (the last 12). One query by (unit_id, user_id, month). */
export async function myMessBills(unit, u) {
  const k = await db();
  const rows = await bk(k, 'bk_mess_bills', unit).where({ user_id: u.id }).whereNot({ status: 'draft' }).orderBy('month', 'desc').limit(12);
  return { bills: rows.map(officerOut) };
}
