// Mess bills. This file: the unit's mess rates (Settings › Mess rates) and the guest bill for each stay.
//   Rates: one unit setting, mess_rates (cached with the unit's settings). Officers: daily messing, fixed monthly
//   subscriptions, days to pay, the mess UPI ID and the PMC who signs. Guests: room rent per night for each room and
//   the price of each meal. Only the CO, 2IC and Super Admin change them.
//   Guest bill: room rent for the nights stayed, meals for each day of the stay, and extras. Until it is saved the
//   bill is worked out from today's rates and the stay's times; once saved it is kept as made (bill_lines), so a
//   later change of rates leaves it alone. Mess staff and approvers make and settle it.
import { db } from './db.js';
import { bk } from './unit.js';
import { unitJson, setUnitSetting } from './settings.js';
import { fullName, UserError } from './util.js';
import { istDay, addDays, fromIst, istHm, isCommand, isApprover, guestName, spanText, roomsOf, log } from './booking.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
export const inr = (n) => `₹${Number(n || 0).toLocaleString('en-IN')}`;
const rupees = (v, what) => {
  const raw = String(v ?? '').replace(/[,\s₹]/g, '');
  if (raw === '') return 0;
  if (!/^\d{1,6}$/.test(raw)) bad(`Enter ${what} in whole rupees.`);
  return Number(raw);
};
export const mayBill = (u) => u?.role === 'mess' || isApprover(u);

// ---------------------------------------------------------------- rates
export const MEALS = [['B', 'Breakfast'], ['L', 'Lunch'], ['D', 'Dinner'], ['T', 'Tea']];
const MEAL_KEY = { B: 'breakfast', L: 'lunch', D: 'dinner', T: 'tea' };
export const RATES_DEFAULT = {
  daily: 0, subs: [], dueDays: 10, upi: '', pmc: '',
  rooms: {}, breakfast: 0, lunch: 0, dinner: 0, tea: 0,
};

/** The unit's mess rates (cached: no query). */
export async function messRates(unit) {
  const r = await unitJson(unit, 'mess_rates', {});
  const out = { ...RATES_DEFAULT, ...r };
  out.subs = Array.isArray(r.subs) ? r.subs : [];
  out.rooms = r.rooms && typeof r.rooms === 'object' ? r.rooms : {};
  return out;
}

/** Change the mess rates: the CO, 2IC and Super Admin. */
export async function saveMessRates(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change the mess rates.', 403);
  const k = await db();
  const rooms = await roomsOf(k, unit, { all: true });
  const next = {
    daily: rupees(b.daily, 'the daily messing'),
    breakfast: rupees(b.breakfast, 'each meal'), lunch: rupees(b.lunch, 'each meal'), dinner: rupees(b.dinner, 'each meal'), tea: rupees(b.tea, 'each meal'),
    dueDays: Number(String(b.dueDays ?? 10).trim()),
    upi: str(b.upi, 60), pmc: str(b.pmc, 80),
    subs: [], rooms: {},
  };
  if (!Number.isInteger(next.dueDays) || next.dueDays < 1 || next.dueDays > 60) bad('Days to pay must be between 1 and 60.');
  if (next.upi && !/^[\w.-]{2,}@[\w.-]{2,}$/.test(next.upi)) bad('The UPI ID looks wrong. It is like name@bank.');
  for (const s of (Array.isArray(b.subs) ? b.subs : []).slice(0, 12)) {
    const name = str(s?.name, 60);
    if (!name && !s?.amount) continue;
    if (!name) bad('Give each subscription a name.');
    next.subs.push({ name, amount: rupees(s.amount, `the ${name} amount`) });
  }
  for (const [id, v] of Object.entries(b.rooms || {})) {
    if (!rooms.has(Number(id))) continue;
    next.rooms[id] = rupees(v, `the rent for ${rooms.get(Number(id)).name}`);
  }
  await setUnitSetting(unit, 'mess_rates', next);
  await log(k, unit, u, 'mess.rates', `Mess rates: messing ${inr(next.daily)} a day, meals ${inr(next.breakfast)} / ${inr(next.lunch)} / ${inr(next.dinner)}, ${next.subs.length} subscriptions`);
  return { ok: true, rates: next };
}

// ---------------------------------------------------------------- guest bill
const parse = (t) => { try { return JSON.parse(t || 'null'); } catch { return null; } };
const hour = (d) => Number(istHm(d).slice(0, 2));

/** When the guest was here: the marked arrival and leaving times when there are, else the booked ones. */
export function stayTimes(row) {
  const from = new Date(row.arrived_at || row.start_at);
  const to = new Date(row.departed_at || row.end_at);
  return { from, to: to < from ? from : to };
}

/** Nights stayed: IST dates slept over, at least one. */
export function nightsOf(row) {
  const { from, to } = stayTimes(row);
  const n = Math.round((Date.parse(`${istDay(to)}T00:00:00Z`) - Date.parse(`${istDay(from)}T00:00:00Z`)) / 86400e3);
  return Math.max(1, n);
}

/**
 * The meals a guest is likely to have taken each day, from the arrival and leaving times:
 * arriving before 1000h breakfast, before 1500h lunch, else dinner; leaving after 0900h breakfast, after 1400h lunch,
 * after 2100h dinner. Mess staff change any day on the bill.
 */
export function defaultMeals(row) {
  const { from, to } = stayTimes(row);
  const first = istDay(from);
  const last = istDay(to);
  const out = {};
  for (let d = first; d <= last && Object.keys(out).length < 62; d = addDays(d, 1)) {
    let m = 'BLD';
    if (d === first) m = hour(from) < 10 ? 'BLD' : hour(from) < 15 ? 'LD' : 'D';
    if (d === last) {
      const keep = (hour(to) >= 9 ? 'B' : '') + (hour(to) >= 14 ? 'L' : '') + (hour(to) >= 21 ? 'D' : '');
      m = [...m].filter((c) => keep.includes(c)).join('');
    }
    out[d] = m;
  }
  return out;
}

/** Work out a bill from its parts. */
export function billTotal({ nights, rate, meals, prices, extras }) {
  const rent = nights * rate;
  const days = Object.entries(meals).sort(([a], [b]) => a.localeCompare(b)).map(([day, m]) => ({
    day, meals: m, amount: [...m].reduce((s, c) => s + (Number(prices[MEAL_KEY[c]]) || 0), 0),
  }));
  const mealsTotal = days.reduce((s, x) => s + x.amount, 0);
  const extrasTotal = extras.reduce((s, x) => s + x.amount, 0);
  return { rent, days, mealsTotal, extrasTotal, total: rent + mealsTotal + extrasTotal };
}

const pricesOf = (r) => ({ breakfast: r.breakfast, lunch: r.lunch, dinner: r.dinner, tea: r.tea });

/** One stay's bill: as saved, else as it would be today. Rooms: from roomsOf (one query) when not passed. */
export async function guestBillOf(k, unit, row, rates, rooms) {
  const saved = parse(row.bill_lines);
  const room = rooms.get(row.room_id);
  const parts = saved || {
    nights: nightsOf(row), rate: Number(rates.rooms[row.room_id]) || 0,
    meals: defaultMeals(row), prices: pricesOf(rates), extras: [],
  };
  const t = billTotal(parts);
  return {
    id: row.id, who: guestName(row), unit: row.unit || '', room: room?.name || '', span: spanText(row), mobile: row.guest_mobile || '',
    from: stayTimes(row).from.toISOString(), to: stayTimes(row).to.toISOString(),
    arrived: !!row.arrived_at, departed: !!row.departed_at,
    nights: parts.nights, rate: parts.rate, prices: parts.prices, meals: parts.meals, extras: parts.extras,
    rent: t.rent, days: t.days, mealsTotal: t.mealsTotal, extrasTotal: t.extrasTotal, total: t.total,
    saved: !!saved, status: row.bill_status || 'unpaid', mode: row.bill_mode || '', note: row.bill_note || '',
    by: row.bill_by || '', at: row.bill_at ? new Date(row.bill_at).toISOString() : null,
    paidAt: row.bill_paid_at ? new Date(row.bill_paid_at).toISOString() : null,
  };
}

async function stayRow(k, unit, id) {
  const row = await bk(k, 'bk_bookings', unit).where({ id: int(id), status: 'confirmed', kind: 'guest' }).first();
  if (!row) bad('Booking not found.', 404);
  return row;
}

/** A guest's bill. Mess staff and approvers. Two queries (the stay, the rooms); the rates are cached. */
export async function guestBill(unit, u, b) {
  if (!mayBill(u)) bad('Only mess staff and approvers can see the bills.', 403);
  const k = await db();
  const row = await stayRow(k, unit, b.id);
  return { bill: await guestBillOf(k, unit, row, await messRates(unit), await roomsOf(k, unit, { all: true })) };
}

const PAY_MODES = ['cash', 'upi', 'card', 'unit'];
/**
 * Save a guest's bill: the nights, meals for each day of the stay and extras, worked out with today's rates; and
 * paid or not. Saving again after a rate change keeps the rates the bill was made with unless `fresh` is set.
 */
export async function saveGuestBill(unit, u, b) {
  if (!mayBill(u)) bad('Only mess staff and approvers can make the bills.', 403);
  const k = await db();
  const row = await stayRow(k, unit, b.id);
  const rates = await messRates(unit);
  const old = parse(row.bill_lines);
  const base = old && !b.fresh ? old : { rate: Number(rates.rooms[row.room_id]) || 0, prices: pricesOf(rates) };
  const nights = b.nights == null ? old?.nights ?? nightsOf(row) : Number(b.nights);
  if (!Number.isInteger(nights) || nights < 1 || nights > 62) bad('Nights must be between 1 and 62.');
  const allowed = defaultMeals(row);
  const meals = {};
  for (const [day, m] of Object.entries(b.meals || old?.meals || allowed)) {
    if (!(day in allowed)) bad('A meal day is outside the stay.');
    const clean = [...new Set(String(m).toUpperCase())].filter((c) => MEAL_KEY[c]).join('');
    meals[day] = MEALS.map(([c]) => c).filter((c) => clean.includes(c)).join('');
  }
  const extras = [];
  for (const x of (Array.isArray(b.extras) ? b.extras : old?.extras || []).slice(0, 20)) {
    const name = str(x?.name, 60);
    if (!name && !x?.amount) continue;
    if (!name) bad('Give each extra a name.');
    extras.push({ name, amount: rupees(x.amount, `the ${name} amount`) });
  }
  const parts = { nights, rate: base.rate, prices: base.prices, meals, extras };
  const { total } = billTotal(parts);
  const status = b.status == null ? row.bill_status || 'unpaid' : b.status;
  if (!['paid', 'unpaid'].includes(status)) bad('Choose paid or not paid.');
  const mode = status === 'paid' ? String(b.mode ?? row.bill_mode ?? '') : '';
  if (status === 'paid' && !PAY_MODES.includes(mode)) bad('Choose how it was paid.');
  const now = new Date();
  await bk(k, 'bk_bookings', unit).where({ id: row.id }).update({
    bill_lines: JSON.stringify(parts), bill_amount: total, bill_status: status, bill_mode: mode || null,
    bill_note: b.note == null ? row.bill_note : str(b.note, 120) || null, bill_by: fullName(u), bill_at: now,
    bill_paid_at: status === 'paid' ? row.bill_paid_at || now : null, updated_at: now,
  });
  await log(k, unit, u, 'mess.bill', `${guestName(row)} · ${inr(total)} · ${status === 'paid' ? `paid (${mode})` : 'not paid'}`, row.id);
  const fresh = await stayRow(k, unit, row.id);
  return { bill: await guestBillOf(k, unit, fresh, rates, await roomsOf(k, unit, { all: true })) };
}

/** 2026-12 → { from, to } as times: the IST month. */
export function monthSpan(month) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(month || ''))) bad('Pick a month.');
  const [y, m] = month.split('-').map(Number);
  const next = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`;
  return { from: fromIst(`${month}-01`, '00:00'), to: fromIst(`${next}-01`, '00:00') };
}

/**
 * The guest bills of a month: every stay that ended (or ends) in it, with its bill. Mess staff and approvers.
 * Two queries: the rooms, and the stays by (unit_id, end_at); the rates are cached.
 */
export async function monthGuests(unit, u, b) {
  if (!mayBill(u)) bad('Only mess staff and approvers can see the bills.', 403);
  const month = b.month || istDay().slice(0, 7);
  const { from, to } = monthSpan(month);
  const k = await db();
  const rooms = await roomsOf(k, unit, { all: true });
  const rows = await bk(k, 'bk_bookings', unit).where('end_at', '>=', from).where('end_at', '<', to)
    .where({ status: 'confirmed', kind: 'guest' }).orderBy('end_at').limit(500);
  const rates = await messRates(unit);
  const bills = [];
  for (const row of rows) bills.push(await guestBillOf(k, unit, row, rates, rooms));
  const sum = (f) => bills.filter(f).reduce((s, x) => s + x.total, 0);
  return {
    month, bills,
    totals: {
      billed: sum(() => true), paid: sum((x) => x.status === 'paid'), due: sum((x) => x.status !== 'paid'),
      paidCount: bills.filter((x) => x.status === 'paid').length, dueCount: bills.filter((x) => x.status !== 'paid').length,
      inRoom: bills.filter((x) => x.arrived && !x.departed).length,
    },
    ratesSet: Object.keys(rates.rooms).length > 0 || rates.breakfast + rates.lunch + rates.dinner > 0,
  };
}
