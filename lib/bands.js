// Band bookings for one unit (the Jazz Band and the Pipe Band), copied from Forefirst Booking
// (kainlee app/api/booking/route.js, band.*) and made per unit: every query goes through bk().
//   Officers ask; approvers approve or decline; the CO, 2IC and Super Admin book straight away.
//   The playing time may not be known yet (Time TBC: kept as the whole day), and a booking may run up to 15 days.
//   A clash: the band is already playing at an overlapping time → stopped (an approver may go ahead anyway).
//   Any other booking of the band that day → a warning only.
// Not here yet (next PR): the advance payment, hours played and the balance.
import { db } from './db.js';
import { bk, bkInsert } from './unit.js';
import { unitSetting, setUnitSetting } from './settings.js';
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

/** The bands this unit has (unit setting bands: "jazz,pipe" by default). */
export async function unitBands(unit) {
  const v = await unitSetting(unit, 'bands', 'jazz,pipe');
  return String(v).split(',').filter((b) => BAND_NAME[b]);
}

export async function saveUnitBands(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change this.', 403);
  const list = Object.keys(BAND_NAME).filter((x) => (b.bands || []).includes(x));
  await setUnitSetting(unit, 'bands', list.join(','));
  const k = await db();
  await log(k, unit, u, 'band.settings', list.length ? `Bands: ${list.map((x) => BAND_NAME[x]).join(', ')}` : 'Bands: none');
  return { bands: list };
}

const mayBook = (u) => ['officer', 'approver'].includes(u?.role);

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
  if (!band || !(await unitBands(unit)).includes(band)) bad('Choose the band.');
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
export function bandOut(r, { contacts = false } = {}) {
  return {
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
 * 3 queries at most, each on an index starting with unit_id.
 */
export async function bandData(unit, u) {
  const k = await db();
  const bands = await unitBands(unit);
  const from = fromIst(addDays(istDay(), -1), '00:00');
  const contacts = isApprover(u) || u.role === 'mess';
  const list = bands.length ? await bk(k, 'bk_bands', unit).where('status', 'confirmed').where('start_at', '>=', new Date(from.getTime() - 15 * 86400e3)).where('end_at', '>', from).where('start_at', '<', new Date(from.getTime() + 61 * 86400e3)).orderBy('start_at').limit(200) : [];
  // approvers: every request still waiting, whatever its date
  const waiting = isApprover(u) ? await bk(k, 'bk_bands', unit).where({ status: 'requested' }).where('start_at', '>', new Date(from.getTime() - 15 * 86400e3)).orderBy('start_at').limit(100) : [];
  const mine = await bk(k, 'bk_bands', unit).where({ requested_by: u.id }).where('start_at', '>', new Date(Date.now() - 30 * 86400e3)).orderBy('start_at', 'desc').limit(30);
  return {
    bands: bands.map((b) => ({ key: b, name: BAND_NAME[b] })),
    list: list.map((r) => bandOut(r, { contacts })),
    waiting: waiting.map((r) => bandOut(r, { contacts })),
    mine: mine.map((r) => bandOut(r, { contacts: true })),
    can: { book: mayBook(u), approve: isApprover(u), direct: isCommand(u), settings: isCommand(u) },
  };
}
