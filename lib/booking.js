// Guest rooms for one unit: rooms, the calendar, requests, approvals and cancelling.
// Copied from Forefirst Booking (kainlee lib/booking/core.js and app/api/booking/route.js) and made
// per unit: every query goes through bk() / bkInsert(), so one unit never sees another's rooms or guests.
// WhatsApp to guests: lib/guestwa.js. Not here yet (later PRs): splits, bands.
import crypto from 'node:crypto';
import { db } from './db.js';
import { bk, bkInsert } from './unit.js';
import { unitSetting } from './settings.js';
import { mobile10, isMobile, fullName, UserError } from './util.js';
import { afterConfirm, afterChange, afterCancel, waOut, guestWaSettings } from './guestwa.js';
import { bandFees } from './bandpay.js';
import { bandAccount } from './bandlink.js';
import { unitModules } from './modules.js';
import { messRates } from './messbill.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };

// ---------------------------------------------------------------- IST
const IST = 5.5 * 3600e3;
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const ist = (d) => new Date(new Date(d).getTime() + IST); // read with getUTC*
export const istDay = (d = new Date()) => ist(d).toISOString().slice(0, 10);
export const istHm = (d) => ist(d).toISOString().slice(11, 16);
export const fromIst = (day, hm = '12:00') => new Date(`${day}T${hm}:00+05:30`);
export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400e3).toISOString().slice(0, 10);
export const hrs = (d) => `${istHm(d).replace(':', '')}h`;
export const isDay = (v) => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));
export const isHm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));
const short = (day) => `${day.slice(8, 10)} ${MON[Number(day.slice(5, 7)) - 1]}`;

// ---------------------------------------------------------------- people
export const guestName = (b) => [b.guest_rank, b.guest_name].filter(Boolean).join(' ') || 'Guest';
export const isApprover = (u) => u?.role === 'approver';
/** The CO, the 2IC and the Super Admin: they book straight away, can block rooms and look after the room list. */
export const isCommand = (u) => isApprover(u) && ['co', '2ic', 'super'].includes(u.approver_kind);
export const seesRooms = (u) => !['jazz', 'pipe', 'pri', 'bandnco'].includes(u?.role);
/** Guests' mobile numbers: approvers and mess staff only. */
export const seesContacts = (u) => isApprover(u) || u?.role === 'mess';
/** May this approver decide for this room? Reserve rooms: the CO and the Super Admin (and the 2IC while delegated). */
export function mayApprove(u, room, delegateUntil = '') {
  if (!isApprover(u)) return false;
  if (!room?.reserve) return true;
  if (u.approver_kind === 'co' || u.approver_kind === 'super') return true;
  return u.approver_kind === '2ic' && !!delegateUntil && istDay() <= delegateUntil;
}
const delegateUntil = (unit) => unitSetting(unit, 'reserve_delegate_until', '');

// ---------------------------------------------------------------- rooms
export async function roomsOf(k, unit, { all = false } = {}) {
  const q = bk(k, 'bk_rooms', unit).orderBy([{ column: 'sort' }, { column: 'id' }]);
  if (!all) q.where({ active: true });
  const rows = await q;
  return new Map(rows.map((r) => [r.id, { ...r, reserve: !!r.reserve, active: !!r.active }]));
}
export const roomOut = (r) => ({ id: r.id, name: r.name, grp: r.grp, note: r.note || '', reserve: !!r.reserve, tint: r.tint || '', defaultIn: r.default_in, defaultOut: r.default_out, active: !!r.active, sort: r.sort });

const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const TINT = /^#[0-9a-f]{6}$/i;

/** Add or change a room (the CO, 2IC and Super Admin). */
export async function saveRoom(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change the room list.', 403);
  const name = str(b.name, 40); if (!name) bad('Enter the room’s name.');
  const row = {
    name, grp: str(b.grp, 20) || 'Main', note: str(b.note, 120) || null, reserve: !!b.reserve,
    default_in: isHm(b.defaultIn) ? b.defaultIn : '12:00', default_out: isHm(b.defaultOut) ? b.defaultOut : '10:00',
    active: b.active !== false, tint: TINT.test(b.tint || '') ? b.tint : null,
  };
  const k = await db();
  const same = await bk(k, 'bk_rooms', unit).where({ name }).first();
  if (same && same.id !== int(b.id)) bad(`There is already a room called ${name}.`, 409);
  if (int(b.id)) {
    const n = await bk(k, 'bk_rooms', unit).where({ id: int(b.id) }).update(row);
    if (!n) bad('Room not found.', 404);
    await log(k, unit, u, 'room.edit', name);
    return { id: int(b.id) };
  }
  const max = await bk(k, 'bk_rooms', unit).max('sort as m').first();
  const [id] = await bkInsert(k, 'bk_rooms', unit, { ...row, sort: (max?.m ?? 0) + 1 });
  await log(k, unit, u, 'room.add', name);
  return { id };
}

// ---------------------------------------------------------------- bookings
export function bookingOut(b, rooms, { contacts = false } = {}) {
  const room = rooms.get(b.room_id);
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  return {
    id: b.id, roomId: b.room_id, room: room?.name || null, kind: b.kind, status: b.status,
    rank: b.guest_rank || '', name: b.guest_name || '', who: guestName(b), unit: b.unit || '', guests: b.guests, meal: b.meal || '',
    special: b.special || '', mobile: contacts ? b.guest_mobile || '' : '',
    start: iso(b.start_at), end: iso(b.end_at), inKnown: !!b.in_known, outKnown: !!b.out_known,
    startDay: istDay(b.start_at), endDay: istDay(b.end_at), inHm: istHm(b.start_at), outHm: istHm(b.end_at),
    askedBy: b.requested_name || '', askedById: b.requested_by || null, askedAt: iso(b.created_at),
    decidedBy: b.decided_name || '', decidedAt: iso(b.decided_at), reason: b.reason || '', span: spanText(b),
    changedBy: b.changed_name || '', changedAt: iso(b.changed_at), changedWhat: b.changed_what || '', overlap: b.overlap_note || '',
    arrived: iso(b.arrived_at), arrivedBy: b.arrived_by || '', departed: iso(b.departed_at), departedBy: b.departed_by || '', plannedEnd: iso(b.planned_end_at),
    wa: contacts ? waOut(b) : null,
    bill: contacts && b.bill_status ? { amount: b.bill_amount ?? null, status: b.bill_status, mode: b.bill_mode || '', note: b.bill_note || '', by: b.bill_by || '', at: iso(b.bill_at) } : null,
  };
}

/** Bookings overlapping a time range: one indexed query (unit_id, status, start_at). */
export function bookingsBetween(k, unit, from, to, statuses = ['confirmed', 'requested']) {
  return bk(k, 'bk_bookings', unit).whereIn('status', statuses).where('start_at', '<', to).where('end_at', '>', from).orderBy('start_at');
}

export const spanText = (b) => {
  const a = istDay(b.start_at); const z = istDay(b.end_at);
  if (a === z) return `${short(a)} ${hrs(b.start_at)}–${hrs(b.end_at)}`;
  return `${short(a)}${b.in_known ? ` ${hrs(b.start_at)}` : ''} – ${short(z)}${b.out_known ? ` ${hrs(b.end_at)}` : ''}`;
};

const TIGHT_MS = 2 * 3600e3;
/** How a stay fits one room: free, tight (fits, but the change-over is close or a time is not given) or clash. */
export function fit(roomBookings, start, end, exceptId = null) {
  const s = new Date(start).getTime(); const e = new Date(end).getTime();
  const others = roomBookings.filter((b) => b.id !== exceptId && b.status === 'confirmed');
  const clash = others.filter((b) => new Date(b.start_at).getTime() < e && new Date(b.end_at).getTime() > s);
  const waiting = roomBookings.filter((b) => b.id !== exceptId && b.status === 'requested' && new Date(b.start_at).getTime() < e && new Date(b.end_at).getTime() > s);
  if (clash.length) return { state: 'clash', with: clash, waiting };
  const tight = others.filter((b) => {
    const bs = new Date(b.start_at).getTime(); const be = new Date(b.end_at).getTime();
    const before = be <= s && s - be < TIGHT_MS + (b.out_known ? 0 : 6 * 3600e3) && istDay(be) === istDay(s);
    const after = bs >= e && bs - e < TIGHT_MS + (b.in_known ? 0 : 6 * 3600e3) && istDay(bs) === istDay(e);
    return before || after;
  });
  if (tight.length) return { state: 'tight', with: tight, waiting };
  return { state: 'free', with: [], waiting };
}

/** Every active room for a stay, best first, with the reason in words. Two queries. */
export async function whereCanStay(unit, start, end, exceptId = null) {
  const k = await db();
  const rooms = await roomsOf(k, unit);
  const all = await bookingsBetween(k, unit, new Date(new Date(start).getTime() - 86400e3), new Date(new Date(end).getTime() + 86400e3));
  const rank = { free: 0, tight: 1, clash: 2 };
  return [...rooms.values()].map((r) => {
    const f = fit(all.filter((b) => b.room_id === r.id), start, end, exceptId);
    let why;
    if (f.state === 'clash') why = f.with.map((b) => `${guestName(b)} ${spanText(b)}`).join(', ');
    else if (f.state === 'tight') why = f.with.map((b) => (new Date(b.end_at) <= new Date(start)
      ? `${guestName(b)} leaves ${short(istDay(b.end_at))} ${b.out_known ? hrs(b.end_at) : '(time not given)'}`
      : `${guestName(b)} arrives ${short(istDay(b.start_at))} ${b.in_known ? hrs(b.start_at) : '(time not given)'}`)).join(', ');
    else why = 'Free for the whole stay';
    if (f.waiting.length) why += ` · waiting for approval: ${f.waiting.map(guestName).join(', ')}`;
    return { roomId: r.id, room: r.name, grp: r.grp, reserve: r.reserve, tint: r.tint || '', state: f.state, why, sort: r.sort };
  }).sort((a, b) => rank[a.state] - rank[b.state] || Number(a.reserve) - Number(b.reserve) || a.sort - b.sort);
}

/** A stay from the form: { inDay, inHm, outDay, outHm } → start/end and which times were given. */
export function stay(b, room) {
  if (!isDay(b.inDay) || !isDay(b.outDay)) bad('Choose the arrival and departure dates.');
  const inKnown = isHm(b.inHm); const outKnown = isHm(b.outHm);
  const start = fromIst(b.inDay, inKnown ? b.inHm : room?.default_in || '12:00');
  const end = fromIst(b.outDay, outKnown ? b.outHm : room?.default_out || '10:00');
  if (end <= start) bad('Departure must be after arrival.');
  if (end - start > 92 * 86400e3) bad('A stay can be at most 3 months.');
  return { start, end, inKnown, outKnown };
}
function guestFields(b) {
  const name = str(b.name, 160);
  if (!name) bad('Enter the guest’s name (or what the booking is for).');
  const mobile = b.mobile ? mobile10(b.mobile) : '';
  if (mobile && !isMobile(mobile)) bad('The guest’s mobile must be 10 digits.');
  const guests = Number(b.guests) || 1;
  if (guests < 1 || guests > 20) bad('Number of guests must be 1 to 20.');
  return { guest_rank: str(b.rank, 30) || null, guest_name: name, unit: str(b.unit, 80) || null, guest_mobile: mobile || null, guests, meal: str(b.meal, 20) || null, special: str(b.special, 300) || null };
}
const clashText = (room, f) => `${room.name} is not free: ${f.with.map((x) => `${guestName(x)} ${spanText(x)}`).join(', ')}.`;
async function roomBookings(k, unit, roomId, start, end) {
  return (await bookingsBetween(k, unit, new Date(start.getTime() - 86400e3), new Date(end.getTime() + 86400e3))).filter((x) => x.room_id === roomId);
}

export async function log(k, unit, u, action, details, bookingId = null, undo = null) {
  try {
    await bkInsert(k, 'bk_log', unit, { who: str(fullName(u) || 'System', 160), action, details: str(details, 600), booking_id: bookingId, undo: undo ? JSON.stringify(undo) : null, at: new Date() });
  } catch (e) { console.error('[regidesk] log', e.message); }
}

/** Ask for a room. The CO, 2IC and Super Admin book straight away; everyone else's request waits for an approver. */
export async function requestRoom(unit, u, b) {
  if (!seesRooms(u) || u.role === 'viewer') bad('Your role cannot book guest rooms.', 403);
  const k = await db();
  const rooms = await roomsOf(k, unit);
  const room = b.roomId ? rooms.get(int(b.roomId)) : null;
  if (b.roomId && !room) bad('Choose a room.');
  const st = stay(b, room);
  const g = guestFields(b);
  if (b.block && !isCommand(u)) bad('Only the CO, 2IC and Super Admin can block a room.', 403);
  const direct = isCommand(u);
  if (direct && !room) bad('Choose the room to book.');
  if (direct && !mayApprove(u, room, await delegateUntil(unit))) bad(`${room.name} is a reserve room: only the CO or the Super Admin can book it.`, 403);
  if (direct) {
    const f = fit(await roomBookings(k, unit, room.id, st.start, st.end), st.start, st.end);
    if (f.state === 'clash') bad(clashText(room, f), 409);
  }
  const now = new Date();
  const [id] = await bkInsert(k, 'bk_bookings', unit, {
    room_id: room?.id || null, kind: b.block ? 'block' : 'guest', status: direct ? 'confirmed' : 'requested', ...g,
    start_at: st.start, end_at: st.end, in_known: st.inKnown, out_known: st.outKnown,
    requested_by: u.id, requested_name: fullName(u), decided_by: direct ? u.id : null, decided_name: direct ? fullName(u) : null, decided_at: direct ? now : null,
    token: crypto.randomBytes(12).toString('base64url').slice(0, 16), source: 'app', created_at: now, updated_at: now,
  });
  const row = await bk(k, 'bk_bookings', unit).where({ id }).first();
  await log(k, unit, u, direct ? 'room.book' : 'room.request', `${guestName(row)} · ${room?.name || 'any room'} · ${spanText(row)}`, id);
  return { id, status: row.status, wa: direct ? await afterConfirm(unit, id) : null };
}

/** Approve (with the room to give) or decline (with a reason) a request. Only the first decision counts. */
export async function decide(unit, u, b) {
  if (!isApprover(u)) bad('Only approvers can do this.', 403);
  const k = await db();
  const row = await bk(k, 'bk_bookings', unit).where({ id: int(b.id) }).first();
  if (!row) bad('Booking not found.', 404);
  if (row.status !== 'requested') bad(`This request is already ${row.status}.`, 409);
  const rooms = await roomsOf(k, unit);
  const until = await delegateUntil(unit);
  if (b.decision === 'reject') {
    const reason = str(b.reason, 200); if (!reason) bad('Give a reason (the officer sees it).');
    const target = rooms.get(row.room_id);
    if (target?.reserve && !mayApprove(u, target, until)) bad('Only the CO or the Super Admin decides for the reserve room.', 403);
    const n = await bk(k, 'bk_bookings', unit).where({ id: row.id, status: 'requested' })
      .update({ status: 'rejected', reason, decided_by: u.id, decided_name: fullName(u), decided_at: new Date(), updated_at: new Date() });
    if (!n) bad('Someone has just decided this request.', 409);
    await log(k, unit, u, 'room.reject', `${guestName(row)}: ${reason}`, row.id);
    return { ok: true };
  }
  if (b.decision !== 'approve') bad('Approve or decline.');
  const room = rooms.get(int(b.roomId) || row.room_id);
  if (!room) bad('Choose the room to give.');
  if (!mayApprove(u, room, until)) bad(`${room.name} is a reserve room: only the CO or the Super Admin can approve it.`, 403);
  const f = fit(await roomBookings(k, unit, room.id, new Date(row.start_at), new Date(row.end_at)), row.start_at, row.end_at, row.id);
  if (f.state === 'clash') bad(clashText(room, f), 409);
  const n = await bk(k, 'bk_bookings', unit).where({ id: row.id, status: 'requested' })
    .update({ status: 'confirmed', room_id: room.id, decided_by: u.id, decided_name: fullName(u), decided_at: new Date(), updated_at: new Date() });
  if (!n) bad('Someone has just decided this request.', 409);
  await log(k, unit, u, 'room.approve', `${guestName(row)} · ${room.name} · ${spanText(row)}`, row.id);
  return { ok: true, room: room.name, wa: await afterConfirm(unit, row.id) };
}

/** Cancel: the officer their own request; approvers and mess staff a confirmed booking, with a reason. */
export async function cancel(unit, u, b) {
  const k = await db();
  const row = await bk(k, 'bk_bookings', unit).where({ id: int(b.id) }).first();
  if (!row) bad('Booking not found.', 404);
  if (!['requested', 'confirmed'].includes(row.status)) bad(`This booking is already ${row.status}.`, 409);
  const own = row.requested_by === u.id && row.status === 'requested';
  if (!own && !isApprover(u) && !(u.role === 'mess' && row.status === 'confirmed')) bad('Only approvers and mess staff can cancel a confirmed booking.', 403);
  const reason = str(b.reason, 200);
  if (row.status === 'confirmed' && !reason) bad('Give a reason (the officer who asked sees it).');
  await bk(k, 'bk_bookings', unit).where({ id: row.id })
    .update({ status: 'cancelled', reason: reason || row.reason, changed_name: fullName(u), changed_at: new Date(), changed_what: 'cancelled', updated_at: new Date() });
  await log(k, unit, u, 'room.cancel', `${guestName(row)} · ${spanText(row)}${reason ? ` · ${reason}` : ''}`, row.id,
    row.status === 'confirmed' ? { status: 'confirmed', reason: row.reason || null } : null);
  return { ok: true, wa: row.status === 'confirmed' ? await afterCancel(unit, row) : null };
}

/** A time clash only: every booking in the way overlaps by hours on one change-over day, never a whole night. */
export function timeClashOnly(withRows, start, end) {
  const s = new Date(start).getTime(); const e = new Date(end).getTime();
  return withRows.length > 0 && withRows.every((b) => {
    const oS = Math.max(s, new Date(b.start_at).getTime()); const oE = Math.min(e, new Date(b.end_at).getTime());
    return oE > oS && oE - oS < 24 * 3600e3 && istDay(new Date(oS)) === istDay(new Date(oE - 1));
  });
}
const changed = (u, what) => ({ changed_name: fullName(u), changed_at: new Date(), changed_what: str(what, 120) || null });
const MOVED_OVER = 'Moved over a time clash';

/**
 * Move a confirmed guest to another room (approvers). A time clash on a change-over day may go ahead when
 * asked (overTime); the booking is then flagged as overlapping. A whole-night clash never goes ahead.
 */
export async function move(unit, u, b) {
  if (!isApprover(u)) bad('Only approvers can move a guest.', 403);
  const k = await db();
  const row = await bk(k, 'bk_bookings', unit).where({ id: int(b.id) }).first();
  if (!row || row.status !== 'confirmed') bad('Booking not found.', 404);
  const rooms = await roomsOf(k, unit);
  const from = rooms.get(row.room_id); const to = rooms.get(int(b.roomId));
  if (!to) bad('Choose the room.');
  if (to.id === row.room_id) return { ok: true };
  if (!mayApprove(u, to, await delegateUntil(unit))) bad(`${to.name} is a reserve room: only the CO or the Super Admin can move a guest into it.`, 403);
  const f = fit(await roomBookings(k, unit, to.id, new Date(row.start_at), new Date(row.end_at)), row.start_at, row.end_at, row.id);
  const timeOnly = f.state === 'clash' && timeClashOnly(f.with, row.start_at, row.end_at);
  const inWay = f.with.map((x) => `${guestName(x)} ${spanText(x)}`).join(', ');
  if (f.state === 'clash' && !(timeOnly && b.overTime)) {
    bad(timeOnly ? `${to.name} has a time clash with ${inWay}. Choose “Move with the time clash” to go ahead.` : `${to.name} is not free: ${inWay}.`, 409);
  }
  await bk(k, 'bk_bookings', unit).where({ id: row.id }).update({
    room_id: to.id, ...changed(u, `room ${from?.name || '?'} → ${to.name}`), updated_at: new Date(),
    ...(timeOnly ? { overlap_note: `${MOVED_OVER} with ${inWay}`.slice(0, 200), overlap_by: fullName(u), overlap_at: new Date(), overlap_ok_by: null, overlap_ok_at: null }
      : String(row.overlap_note || '').startsWith(MOVED_OVER) ? { overlap_note: null, overlap_by: null, overlap_at: null, overlap_ok_by: null, overlap_ok_at: null } : {}),
  });
  await log(k, unit, u, 'room.move', `${guestName(row)}: ${from?.name || '?'} → ${to.name} (${spanText(row)})${timeOnly ? ` · time clash with ${inWay}` : ''}`, row.id, { roomId: row.room_id });
  return { ok: true, state: f.state, overlap: timeOnly };
}

/** Change a booking's dates, times or guest details (approvers). A confirmed stay must still fit its room. */
export async function update(unit, u, b) {
  if (!isApprover(u)) bad('Only approvers can change a booking.', 403);
  const k = await db();
  const row = await bk(k, 'bk_bookings', unit).where({ id: int(b.id) }).first();
  if (!row || !['requested', 'confirmed'].includes(row.status)) bad('Booking not found.', 404);
  const rooms = await roomsOf(k, unit, { all: true });
  const room = rooms.get(row.room_id);
  const st = stay(b, room); const g = guestFields(b);
  if (row.status === 'confirmed' && room) {
    const f = fit(await roomBookings(k, unit, room.id, st.start, st.end), st.start, st.end, row.id);
    if (f.state === 'clash') bad(`${room.name} is not free then: ${f.with.map((x) => `${guestName(x)} ${spanText(x)}`).join(', ')}.`, 409);
  }
  const what = [
    +new Date(row.start_at) !== +st.start || +new Date(row.end_at) !== +st.end || !!row.in_known !== st.inKnown || !!row.out_known !== st.outKnown ? 'dates / timings' : '',
    g.guest_name !== row.guest_name || g.guest_rank !== row.guest_rank ? 'name' : '', g.guest_mobile !== row.guest_mobile ? 'mobile' : '',
    g.unit !== row.unit ? 'unit' : '', g.guests !== row.guests ? 'guests' : '', g.special !== row.special ? 'notes' : '',
  ].filter(Boolean).join(', ') || 'details';
  await bk(k, 'bk_bookings', unit).where({ id: row.id }).update({ ...g, start_at: st.start, end_at: st.end, in_known: st.inKnown, out_known: st.outKnown, ...changed(u, what), updated_at: new Date() });
  const fresh = await bk(k, 'bk_bookings', unit).where({ id: row.id }).first();
  await log(k, unit, u, 'room.update', `${guestName(fresh)} · ${what} · ${spanText(fresh)}`, row.id);
  return { ok: true, wa: row.status === 'confirmed' ? await afterChange(unit, row) : null };
}

/** Approvers: the last 60 changes, with Undo on moves and cancellations. One query (unit_id, at). */
export async function history(unit, u) {
  if (!isApprover(u)) bad('Only approvers can see this.', 403);
  const k = await db();
  const rows = await bk(k, 'bk_log', unit).orderBy('at', 'desc').orderBy('id', 'desc').limit(60);
  return { rows: rows.map((r) => ({ id: r.id, who: r.who, action: r.action, details: r.details, at: new Date(r.at).toISOString(), undo: !!r.undo && ['room.move', 'room.cancel'].includes(r.action) })) };
}

/** Undo a move (back to the old room) or a cancellation (if the room is still free). Each can be undone once. */
export async function undo(unit, u, b) {
  if (!isApprover(u)) bad('Only approvers can undo.', 403);
  const k = await db();
  const l = await bk(k, 'bk_log', unit).where({ id: int(b.logId) }).first();
  if (!l?.undo || !['room.move', 'room.cancel'].includes(l.action)) bad('Nothing to undo.');
  const was = JSON.parse(l.undo);
  if (l.action === 'room.move') {
    const r = await move(unit, u, { id: l.booking_id, roomId: was.roomId, overTime: true });
    await bk(k, 'bk_log', unit).where({ id: l.id }).update({ undo: null });
    return r;
  }
  const row = await bk(k, 'bk_bookings', unit).where({ id: l.booking_id }).first();
  if (!row || row.status !== 'cancelled') bad('This booking is no longer cancelled.', 409);
  const rooms = await roomsOf(k, unit, { all: true });
  const room = rooms.get(row.room_id);
  if (room) {
    const f = fit(await roomBookings(k, unit, room.id, new Date(row.start_at), new Date(row.end_at)), row.start_at, row.end_at, row.id);
    if (f.state === 'clash') bad(`${room.name} has been given to someone else: ${f.with.map((x) => `${guestName(x)} ${spanText(x)}`).join(', ')}.`, 409);
  }
  const n = await bk(k, 'bk_bookings', unit).where({ id: row.id, status: 'cancelled' }).update({ status: 'confirmed', reason: was.reason, ...changed(u, 'restored'), updated_at: new Date() });
  if (!n) bad('This booking is no longer cancelled.', 409);
  await bk(k, 'bk_log', unit).where({ id: l.id }).update({ undo: null });
  await log(k, unit, u, 'room.restore', `${guestName(row)} · ${room?.name || '?'} · ${spanText(row)}`, row.id);
  return { ok: true };
}

/**
 * Everything the booking screen shows, in at most six queries: rooms, bookings in the range, my recent
 * requests, requests waiting (approvers), people asking for access (CO, 2IC, Super Admin) and the
 * 2IC delegation setting (cached). from/to: IST days, at most 62 days apart.
 */
export async function bookingData(unit, u, b = {}) {
  const today = istDay();
  const from = isDay(b.from) ? b.from : addDays(today, -1);
  let to = isDay(b.to) ? b.to : addDays(from, 20);
  if (to < from) to = from;
  if (to > addDays(from, 62)) to = addDays(from, 62);
  const k = await db();
  const modules = await unitModules(unit); // cached unit settings: no query
  const sees = seesRooms(u) && modules.rooms.on;
  const rooms = sees ? await roomsOf(k, unit, { all: isCommand(u) }) : new Map();
  const list = sees ? await bookingsBetween(k, unit, fromIst(from, '00:00'), fromIst(addDays(to, 1), '00:00')) : [];
  const mine = !sees ? [] : await bk(k, 'bk_bookings', unit).where({ requested_by: u.id }).where('start_at', '>', new Date(Date.now() - 30 * 86400e3)).orderBy('start_at', 'desc').limit(40);
  // approvers: every request still waiting, whatever its dates (index unit_id, status, start_at)
  const pending = isApprover(u) && sees ? await bk(k, 'bk_bookings', unit).where({ status: 'requested' }).where('start_at', '>', new Date(Date.now() - 2 * 86400e3)).orderBy('start_at').limit(100) : [];
  const contacts = seesContacts(u);
  const until = await delegateUntil(unit);
  const asking = isCommand(u) ? Number((await bk(k, 'bk_users', unit).where({ status: 'pending' }).count('id as n').first())?.n) || 0 : 0;
  return {
    today, from, to,
    rooms: sees ? [...rooms.values()].map(roomOut) : [],
    bookings: list.map((x) => bookingOut(x, rooms, { contacts })),
    mine: mine.map((x) => bookingOut(x, rooms, { contacts: true })),
    pending: pending.map((x) => ({ ...bookingOut(x, rooms, { contacts }), mayDecide: !rooms.get(x.room_id)?.reserve || mayApprove(u, rooms.get(x.room_id), until) })),
    asking,
    modules,
    guestWa: isCommand(u) && sees ? await guestWaSettings(unit) : null, // from the cached unit settings: no query
    bandFees: isCommand(u) && (modules.jazz.on || modules.pipe.on) ? await bandFees(unit) : null, // cached: no query
    bandAccount: isCommand(u) && (modules.jazz.on || modules.pipe.on) ? await bandAccount(unit) : null, // cached: no query
    messRates: isCommand(u) ? await messRates(unit) : null, // cached: no query
    can: {
      approve: isApprover(u), command: isCommand(u), mess: messOrApprover(u), cancel: isApprover(u) || u.role === 'mess', book: sees && u.role !== 'viewer',
      reserve: [...rooms.values()].some((r) => r.reserve && mayApprove(u, r, until)),
      rooms: sees,
      staff: ['jazz', 'pipe', 'bandnco'].includes(u.role),
      bands: ['officer', 'approver', 'jazz', 'pipe', 'bandnco', 'pri'].includes(u.role) && (modules.jazz.on || modules.pipe.on),
      settings: isCommand(u),
      bills: messOrApprover(u),
      myBills: u.role === 'officer',
      invites: ['officer', 'approver', 'mess'].includes(u.role), // what each sees: lib/invites.js
      domains: u.role === 'approver' && u.approver_kind === 'super',
    },
  };
}

// ---------------------------------------------------------------- mess staff
const messOrApprover = (u) => u?.role === 'mess' || isApprover(u);

/**
 * Mark a guest arrived or left: now, or at a time the staff picks (marked later). Not in the future, not long
 * before the stay. Leaving before the booked check-out frees the room from then; undoing it brings the booking back.
 */
export async function mark(unit, u, b) {
  if (!messOrApprover(u)) bad('Only mess staff and approvers can do this.', 403);
  if (!['arrived', 'departed'].includes(b.what)) bad('Unknown mark.');
  const k = await db();
  const row = await bk(k, 'bk_bookings', unit).where({ id: int(b.id), status: 'confirmed' }).first();
  if (!row || row.kind !== 'guest') bad('Booking not found.', 404);
  const on = b.on !== false;
  let at = new Date();
  if (on && b.at) {
    at = new Date(b.at);
    if (Number.isNaN(at.getTime())) bad('Pick a valid date and time.');
    if (at.getTime() > Date.now() + 5 * 60e3) bad('That time is still to come. Pick a time that has passed.');
    if (at < new Date(new Date(row.start_at).getTime() - 2 * 86400e3)) bad('That is more than 2 days before the stay starts.');
  }
  const set = { updated_at: new Date() };
  if (b.what === 'arrived') {
    if (!on && row.departed_at) bad('Undo “left” first.');
    Object.assign(set, { arrived_at: on ? at : null, arrived_by: on ? fullName(u) : null });
  } else {
    if (on && !row.arrived_at) bad('Mark the guest arrived first.');
    // stored times are whole seconds (MySQL rounds), so allow one second
    if (on && at.getTime() < new Date(row.arrived_at).getTime() - 1000) bad('The leaving time is before the arrival time.');
    Object.assign(set, { departed_at: on ? at : null, departed_by: on ? fullName(u) : null });
    if (on && at < new Date(row.end_at)) Object.assign(set, { planned_end_at: row.planned_end_at || row.end_at, end_at: at < new Date(row.start_at) ? row.start_at : at });
    if (!on && row.planned_end_at) {
      // putting the booked check-out back must not clash with someone given the room since
      const f = fit(await roomBookings(k, unit, row.room_id, new Date(row.start_at), new Date(row.planned_end_at)), row.start_at, row.planned_end_at, row.id);
      if (f.state === 'clash') bad(`The room has been given to ${f.with.map(guestName).join(', ')} since. Change the dates instead.`, 409);
      Object.assign(set, { end_at: row.planned_end_at, planned_end_at: null });
    }
  }
  await bk(k, 'bk_bookings', unit).where({ id: row.id }).update(set);
  await log(k, unit, u, `mess.${b.what}`, `${guestName(row)} ${on ? `at ${hrs(at)} on ${short(istDay(at))}` : '(undone)'}`, row.id);
  return { ok: true };
}

const BILL_MODES = ['cash', 'upi', 'card', 'unit'];
/** The guest room bill: amount in whole rupees, paid or not, and how. */
export async function bill(unit, u, b) {
  if (!messOrApprover(u)) bad('Only mess staff and approvers can do this.', 403);
  const k = await db();
  const row = await bk(k, 'bk_bookings', unit).where({ id: int(b.id), status: 'confirmed' }).first();
  if (!row || row.kind !== 'guest') bad('Booking not found.', 404);
  const raw = String(b.amount ?? '').trim();
  if (!/^\d{1,7}$/.test(raw)) bad('Enter the amount in whole rupees.');
  const amount = Number(raw);
  const status = ['paid', 'unpaid'].includes(b.status) ? b.status : bad('Choose paid or not paid.');
  const mode = status === 'paid' ? String(b.mode || '') : '';
  if (status === 'paid' && !BILL_MODES.includes(mode)) bad('Choose how it was paid.');
  const now = new Date();
  await bk(k, 'bk_bookings', unit).where({ id: row.id }).update({
    bill_amount: amount, bill_status: status, bill_mode: mode || null, bill_note: str(b.note, 120) || null, bill_by: fullName(u), bill_at: now,
    bill_paid_at: status === 'paid' ? row.bill_paid_at || now : null, updated_at: now,
  });
  await log(k, unit, u, 'mess.bill', `${guestName(row)} · ₹${amount.toLocaleString('en-IN')} · ${status === 'paid' ? `paid (${mode})` : 'not paid'}`, row.id);
  return { ok: true };
}

/** Tonight's occupancy (at 2000h IST), as text to paste in the unit's WhatsApp group. Two queries. */
export async function occupancy(unit, u) {
  if (!messOrApprover(u)) bad('Only mess staff and approvers can do this.', 403);
  const k = await db();
  const day = istDay();
  const rooms = await roomsOf(k, unit);
  const at = fromIst(day, '20:00');
  const list = await bookingsBetween(k, unit, at, new Date(at.getTime() + 1), ['confirmed']);
  const lines = [...rooms.values()].map((r) => {
    const x = list.find((y) => y.room_id === r.id);
    return `${r.name}: ${x ? (x.kind === 'block' ? `Blocked (${x.guest_name})` : `${guestName(x)} (till ${short(istDay(x.end_at))})`) : 'Not occupied'}`;
  });
  await log(k, unit, u, 'mess.occupancy', `Occupancy ${day}: ${list.filter((x) => x.kind === 'guest').length} of ${rooms.size}`);
  return { text: `*Guest Room Occupancy : ${short(day)} ${day.slice(2, 4)}*\n\n${lines.join('\n')}` };
}
