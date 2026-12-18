// Band bookings for one unit (the Jazz Band and the Pipe Band), copied from Forefirst Booking
// (kainlee app/api/booking/route.js, band.*) and made per unit: every query goes through bk().
//   Officers ask; approvers approve or decline; the CO, 2IC and Super Admin book straight away.
//   The playing time may not be known yet (Time TBC: kept as the whole day), and a booking may run up to 15 days.
//   A clash: the band is already playing at an overlapping time → stopped (an approver may go ahead anyway).
//   Any other booking of the band that day → a warning only.
// Hours played: the band's staff (Jazz Band / Pipe Band staff, or the Band NCO) enter the hours for each day
// after the playing time ends, until 3 days after the last day; after that only the CO or Super Admin.
// Fees and payments: lib/bandpay.js.
import { db } from './db.js';
import { bk, bkInsert } from './unit.js';
import { unitModules } from './modules.js';
import { bandFees, moneyOut, mayPay } from './bandpay.js';
import { mobile10, isMobile, fullName, UserError } from './util.js';
import { istDay, istHm, fromIst, addDays, isDay, isHm, isApprover, isCommand, log } from './booking.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

export const BAND_NAME = { jazz: 'Jazz Band', pipe: 'Pipe Band' };
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (day) => `${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`;
const hm = (d) => istHm(d).replace(':', '');
export const playText = (r) => (r.time_tbc ? 'time TBC' : `${hm(r.start_at)}–${hm(r.end_at)}h`);
const whenText = (r) => {
  const a = istDay(r.start_at); const z = istDay(new Date(new Date(r.end_at).getTime() - 1));
  return `${dayLabel(a)}${z !== a ? ` – ${dayLabel(z)}` : ''} · ${playText(r)}`;
};

/** The bands this unit has: the Jazz Band and Pipe Band modules that are on (lib/modules.js). */
export async function unitBands(unit) {
  const m = await unitModules(unit);
  return Object.keys(BAND_NAME).filter((b) => m[b].on);
}

const mayBook = (u) => ['officer', 'approver'].includes(u?.role);
/** Band staff see only their own band (the Band NCO both); everyone else who may book sees all. */
export const isBandStaff = (u) => ['jazz', 'pipe', 'bandnco'].includes(u?.role);
const seesBand = (u, band) => !isBandStaff(u) || u.role === 'bandnco' || u.role === band;
const isBoss = (u) => u?.role === 'approver' && ['co', 'super'].includes(u.approver_kind);

// ---------------------------------------------------------------- hours played
const LOCK_DAYS = 3;
const atIst = (day, hmv) => fromIst(day, hmv);
/**
 * One entry per day played: { day, opens }: opens is the end of play that day (2200h when the time is TBC).
 * A booking playing past midnight (2000–0100h) belongs to the day it starts.
 */
export function perfDays(start, end, tbc) {
  const sHm = istHm(start); const eHm = istHm(end);
  const wraps = !tbc && eHm <= sHm;
  const d0 = istDay(start); let dN = istDay(end); if (wraps) dN = addDays(dN, -1);
  const n = Math.max(1, Math.min(15, Math.round((Date.parse(`${dN}T00:00:00Z`) - Date.parse(`${d0}T00:00:00Z`)) / 86400e3) + 1));
  return Array.from({ length: n }, (_, i) => { const day = addDays(d0, i); return { day, opens: tbc ? atIst(day, '22:00') : atIst(wraps ? addDays(day, 1) : day, eHm) }; });
}
const parseArr = (t) => { try { const a = JSON.parse(t || 'null'); return Array.isArray(a) ? a : []; } catch { return []; } };
export function perfOut(r, u, now = new Date()) {
  const days = perfDays(r.start_at, r.end_at, !!r.time_tbc);
  const h = parseArr(r.perf_hours);
  const lockAt = new Date(days[days.length - 1].opens.getTime() + LOCK_DAYS * 86400e3);
  const staff = u?.role === 'bandnco' || u?.role === r.band;
  return {
    days: days.map((d, i) => ({ day: d.day, opens: d.opens.toISOString(), hours: h[i] ?? null, open: now >= d.opens })),
    by: r.perf_by || '', lockAt: lockAt.toISOString(), locked: now > lockAt,
    canEnter: r.status === 'confirmed' && now >= days[0].opens && (isBoss(u) || (staff && now <= lockAt)),
  };
}

/** Enter (or correct) the hours played, one figure per day. */
export async function enterHours(unit, u, b, now = new Date()) {
  const k = await db();
  const row = await bk(k, 'bk_bands', unit).where({ id: int(b.id) }).first();
  if (!row || row.status !== 'confirmed') bad('Band booking not found.', 404);
  if (!(await unitBands(unit)).includes(row.band)) bad(`The ${BAND_NAME[row.band]} is not available for your unit.`, 403);
  const o = perfOut(row, u, now);
  if (!o.canEnter) bad(o.locked && (u.role === 'bandnco' || u.role === row.band) ? 'The hours are locked now. Only the CO or the Super Admin can change them.' : 'Only the band staff can enter the hours played, after the band has played.', 403);
  const days = perfDays(row.start_at, row.end_at, !!row.time_tbc);
  const cur = parseArr(row.perf_hours);
  const given = Array.isArray(b.hours) ? b.hours : [];
  if (given.length !== days.length) bad('Enter the hours for each day.');
  const next = days.map((d, i) => {
    const v = given[i];
    if (v == null || v === '') return cur[i] ?? null;
    const h = Math.ceil(Number(v));
    if (!Number.isFinite(h) || h < 1 || h > 12) bad(`${dayLabel(d.day)}: the hours played must be between 1 and 12.`);
    if (now < d.opens && !isBoss(u)) bad(`${dayLabel(d.day)}: enter the hours after the band has played (${hm(d.opens)}h).`, 409);
    return h;
  });
  if (next.every((h, i) => h === (cur[i] ?? null))) return { ok: true, same: true };
  await bk(k, 'bk_bands', unit).where({ id: row.id }).update({ perf_hours: JSON.stringify(next), perf_by: fullName(u), perf_at: now });
  const line = days.map((d, i) => `${dayLabel(d.day)} ${next[i] ?? '–'} h`).join(', ');
  await log(k, unit, u, cur.some((x) => x != null) ? 'band.perf.change' : 'band.perf', `${BAND_NAME[row.band]} · ${row.occasion}: hours played ${line}`);
  return { ok: true };
}

/** The form → the row's fields. row: the booking being changed (keeps its number of days for a Time TBC one). */
function parse(b) {
  const tbc = !!b.tbc || (!b.from && !b.to);
  if (!isDay(b.day)) bad('Choose the date.');
  if (!tbc && (!isHm(b.from) || !isHm(b.to))) bad('Enter both playing times, or tick “Time not known yet”.');
  const endDay = isDay(b.endDay) && b.endDay > b.day ? b.endDay : b.day;
  if (Math.round((Date.parse(`${endDay}T00:00:00Z`) - Date.parse(`${b.day}T00:00:00Z`)) / 86400e3) > 14) bad('A band booking can run for 15 days at most.');
  if (b.day < addDays(istDay(), -1)) bad('That date has passed.');
  const start = fromIst(b.day, tbc ? '00:00' : b.from);
  let end = fromIst(endDay, tbc ? '23:59' : b.to);
  if (end <= start) end = new Date(end.getTime() + 86400e3); // playing past midnight
  const occasion = str(b.occasion, 160);
  if (!occasion) bad('Enter the occasion.');
  const cm = b.contactMobile ? mobile10(b.contactMobile) : '';
  if (cm && !isMobile(cm)) bad('The contact mobile must be 10 digits.');
  return {
    occasion, start_at: start, end_at: end, time_tbc: tbc, report_at: isHm(b.report) ? fromIst(b.day, b.report) : null,
    venue: str(b.venue, 200) || null, dress: str(b.dress, 60) || null,
    contact_name: str(b.contactName, 80) || null, contact_mobile: cm || null,
    category: b.category === 'serving' || b.category === 'retired' ? b.category : null,
  };
}

/** Other confirmed bookings of the band on the same day(s). One indexed query (unit_id, band, start_at). */
async function clash(k, unit, band, start, end, tbc, notId = null) {
  const d0 = fromIst(istDay(start), '00:00');
  const d1 = new Date(fromIst(istDay(new Date(new Date(end).getTime() - 1)), '00:00').getTime() + 86400e3);
  const q = bk(k, 'bk_bands', unit).where({ band, status: 'confirmed' }).where('start_at', '<', d1).where('end_at', '>', d0).where('start_at', '>', new Date(d0.getTime() - 15 * 86400e3)).orderBy('start_at');
  if (notId) q.whereNot('id', notId);
  const rows = await q;
  const overlaps = (r) => new Date(r.start_at) < new Date(end) && new Date(r.end_at) > new Date(start);
  const hard = rows.find((r) => !tbc && !r.time_tbc && overlaps(r)) || null;
  const soft = rows.filter((r) => r !== hard);
  return { hard, warn: soft.length ? `The ${BAND_NAME[band]} also has ${soft.map((r) => `${r.occasion} (${playText(r)})`).join(', ')} that day. Check the timings do not overlap.` : null };
}
const clashText = (band, r) => `The ${BAND_NAME[band]} is already booked then: ${r.occasion} (${playText(r)}).`;

/** Ask for a band (officers, approvers); the CO, 2IC and Super Admin, or an approver with "Book it now", book it. */
export async function requestBand(unit, u, b) {
  if (!mayBook(u)) bad('Your role cannot book a band.', 403);
  const band = BAND_NAME[b.band] ? b.band : null;
  if (!band) bad('Choose the band.');
  if (!(await unitBands(unit)).includes(band)) bad(`The ${BAND_NAME[band]} is not available for your unit.`, 403);
  const f = parse(b);
  const k = await db();
  const cl = await clash(k, unit, band, f.start_at, f.end_at, f.time_tbc);
  const direct = isCommand(u) || (isApprover(u) && !!b.book);
  if (direct && cl.hard && !b.force) bad(clashText(band, cl.hard), 409);
  const now = new Date();
  const [id] = await bkInsert(k, 'bk_bands', unit, {
    band, status: direct ? 'confirmed' : 'requested', ...f, requested_by: u.id, requested_name: fullName(u),
    decided_by: direct ? u.id : null, decided_name: direct ? fullName(u) : null, decided_at: direct ? now : null, created_at: now,
  });
  await log(k, unit, u, direct ? 'band.add' : 'band.request', `${BAND_NAME[band]} · ${f.occasion} · ${whenText(f)}`);
  return { id, status: direct ? 'confirmed' : 'requested', warn: cl.warn, clash: cl.hard ? cl.hard.occasion : null };
}

/** Approve or decline (with a reason). An overlapping booking stops it unless force. Only the first decision counts. */
export async function decideBand(unit, u, b) {
  if (!isApprover(u)) bad('Only approvers can do this.', 403);
  const k = await db();
  const row = await bk(k, 'bk_bands', unit).where({ id: int(b.id) }).first();
  if (!row) bad('Band booking not found.', 404);
  if (row.status !== 'requested') bad(`This request is already ${row.status}.`, 409);
  if (b.decision === 'approve' && !(await unitBands(unit)).includes(row.band)) bad(`The ${BAND_NAME[row.band]} is not available for your unit.`, 403);
  const approve = b.decision === 'approve';
  if (!approve && b.decision !== 'reject') bad('Approve or decline.');
  const reason = str(b.reason, 200);
  if (!approve && !reason) bad('Give a reason (the officer sees it).');
  let warn = null;
  if (approve) {
    const cl = await clash(k, unit, row.band, row.start_at, row.end_at, !!row.time_tbc, row.id);
    if (cl.hard && !b.force) bad(clashText(row.band, cl.hard), 409);
    warn = cl.warn;
  }
  const n = await bk(k, 'bk_bands', unit).where({ id: row.id, status: 'requested' })
    .update({ status: approve ? 'confirmed' : 'rejected', reason: approve ? null : reason, decided_by: u.id, decided_name: fullName(u), decided_at: new Date() });
  if (!n) bad('Someone has just decided this request.', 409);
  await log(k, unit, u, approve ? 'band.approve' : 'band.reject', `${BAND_NAME[row.band]} · ${row.occasion} · ${whenText(row)}${approve ? '' : ` · ${reason}`}`);
  return { ok: true, warn };
}

/** Cancel: the officer their own request; approvers any booking (a reason for a confirmed one). */
export async function cancelBand(unit, u, b) {
  const k = await db();
  const row = await bk(k, 'bk_bands', unit).where({ id: int(b.id) }).first();
  if (!row) bad('Band booking not found.', 404);
  if (!['requested', 'confirmed'].includes(row.status)) bad(`This band booking is already ${row.status}.`, 409);
  const own = row.requested_by === u.id && row.status === 'requested';
  if (!own && !isApprover(u)) bad('Only approvers can cancel a band booking.', 403);
  const reason = str(b.reason, 200);
  if (row.status === 'confirmed' && !reason) bad('Give a reason (the officer who asked sees it).');
  await bk(k, 'bk_bands', unit).where({ id: row.id }).update({ status: 'cancelled', reason: reason || row.reason, changed_name: fullName(u), changed_at: new Date() });
  await log(k, unit, u, 'band.cancel', `${BAND_NAME[row.band]} · ${row.occasion} · ${whenText(row)}${reason ? ` · ${reason}` : ''}`);
  return { ok: true };
}

/** Change a band booking (approvers). A confirmed one is checked for clashes again. */
export async function updateBand(unit, u, b) {
  if (!isApprover(u)) bad('Only approvers can change a band booking.', 403);
  const k = await db();
  const row = await bk(k, 'bk_bands', unit).where({ id: int(b.id) }).first();
  if (!row || !['requested', 'confirmed'].includes(row.status)) bad('Band booking not found.', 404);
  const band = BAND_NAME[b.band] ? b.band : row.band;
  if (!(await unitBands(unit)).includes(band)) bad(`The ${BAND_NAME[band]} is not available for your unit.`, 403);
  const f = parse(b);
  let warn = null;
  if (row.status === 'confirmed') {
    const cl = await clash(k, unit, band, f.start_at, f.end_at, f.time_tbc, row.id);
    if (cl.hard && !b.force) bad(clashText(band, cl.hard), 409);
    warn = cl.warn;
  }
  await bk(k, 'bk_bands', unit).where({ id: row.id }).update({ band, ...f, category: f.category || row.category, changed_name: fullName(u), changed_at: new Date() });
  await log(k, unit, u, 'band.update', `${BAND_NAME[band]} · ${f.occasion} · ${whenText(f)}`);
  return { ok: true, warn };
}

const iso = (d) => (d ? new Date(d).toISOString() : null);
export function bandOut(r, { contacts = false, u = null, fees = null } = {}) {
  return {
    money: fees && u ? moneyOut(r, fees, u) : null, nocharge: r.nocharge ? r.nocharge_note || 'No charge' : '',
    perf: u && r.status === 'confirmed' && (isBandStaff(u) || isApprover(u)) ? perfOut(r, u) : null,
    id: r.id, band: r.band, bandName: BAND_NAME[r.band], status: r.status, occasion: r.occasion, when: whenText(r), play: playText(r), timeTbc: !!r.time_tbc,
    day: istDay(r.start_at), endDay: istDay(new Date(new Date(r.end_at).getTime() - 1)), from: r.time_tbc ? '' : istHm(r.start_at), to: r.time_tbc ? '' : istHm(r.end_at),
    report: r.report_at ? istHm(r.report_at) : '', venue: r.venue || '', dress: r.dress || '', category: r.category || '',
    contactName: r.contact_name || '', contactMobile: contacts ? r.contact_mobile || '' : '',
    askedBy: r.requested_name || '', askedById: r.requested_by || null, decidedBy: r.decided_name || '', reason: r.reason || '',
    changedBy: r.changed_name || '', changedAt: iso(r.changed_at),
    missing: [r.time_tbc && 'playing time', !r.venue && 'venue', !r.contact_mobile && 'contact mobile'].filter(Boolean),
  };
}

/**
 * The Bands tab: bookings from yesterday for 60 days, the person's own, and (approvers) requests waiting.
 * 4 queries at most (band staff, PRI clerk, CO, Super Admin: one more for the last 60 days, for the hours played
 * and the payments due), each on an index starting with unit_id. The fees come from the cached unit settings.
 */
export async function bandData(unit, u) {
  const k = await db();
  const bands = await unitBands(unit);
  const from = fromIst(addDays(istDay(), -1), '00:00');
  const contacts = isApprover(u) || u.role === 'mess' || u.role === 'pri';
  const pay = mayPay(u);
  const fees = await bandFees(unit);
  const sees = (r) => seesBand(u, r.band);
  const list = bands.length ? await bk(k, 'bk_bands', unit).where('status', 'confirmed').where('start_at', '>=', new Date(from.getTime() - 15 * 86400e3)).where('end_at', '>', from).where('start_at', '<', new Date(from.getTime() + 61 * 86400e3)).orderBy('start_at').limit(200) : [];
  // approvers: every request still waiting, whatever its date
  const waiting = isApprover(u) ? await bk(k, 'bk_bands', unit).where({ status: 'requested' }).where('start_at', '>', new Date(from.getTime() - 15 * 86400e3)).orderBy('start_at').limit(100) : [];
  // band staff, the PRI clerk, the CO and Super Admin: performances of the last 60 days (hours played: last 20 days)
  const played = (isBandStaff(u) || isBoss(u) || pay) && bands.length ? await bk(k, 'bk_bands', unit).where({ status: 'confirmed' }).where('start_at', '>', new Date(Date.now() - 60 * 86400e3)).where('start_at', '<=', new Date()).orderBy('start_at', 'desc').limit(150) : [];
  const recent = new Date(Date.now() - 20 * 86400e3);
  const out = (r) => bandOut(r, { contacts, u, fees });
  // payments due: played and not settled, or coming up without the advance
  const seen = new Set();
  const dues = !pay ? [] : [...played, ...list].filter((r) => bands.includes(r.band) && !seen.has(r.id) && seen.add(r.id)).map(out)
    .filter((x) => x.money && (new Date(`${x.day}T00:00:00+05:30`) <= new Date() ? ['unknown', 'advance', 'balance', 'over'].includes(x.money.state) : x.money.state === 'advance'))
    .sort((a, b2) => (a.day < b2.day ? -1 : 1));
  const mine = isBandStaff(u) ? [] : await bk(k, 'bk_bands', unit).where({ requested_by: u.id }).where('start_at', '>', new Date(Date.now() - 30 * 86400e3)).orderBy('start_at', 'desc').limit(30);
  return {
    bands: bands.map((b) => ({ key: b, name: BAND_NAME[b] })),
    list: list.filter((r) => bands.includes(r.band) && sees(r)).map(out),
    hours: (isBandStaff(u) || isBoss(u)) ? played.filter((r) => bands.includes(r.band) && sees(r) && new Date(r.start_at) > recent).map(out).filter((x) => x.perf?.canEnter || x.perf?.days.some((d) => d.hours != null)) : [],
    dues,
    waiting: waiting.map(out),
    mine: mine.map((r) => bandOut(r, { contacts: true, u, fees })),
    can: { book: mayBook(u), approve: isApprover(u), direct: isCommand(u), staff: isBandStaff(u), pay },
  };
}
