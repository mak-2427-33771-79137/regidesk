// WhatsApp to guests, per unit, as Forefirst Booking does it (kainlee lib/booking/guestwa.js and worker.js):
//   confirmed  → the confirmation goes at once or after the unit's delay (10 minutes by default), so a mistake
//                can still be put right before the guest hears of it
//   changed    → if the guest was already told: the new dates
//   cancelled  → if the guest was already told: the cancellation; if not told yet, nothing goes
// The guest is told dates only, never the room. Each unit turns this on in Rooms › WhatsApp to guests.
// wa_status on the booking: off | no number | scheduled | sending | sent | failed | stopped
import { db } from './db.js';
import { bk, unitUrl, dueGuestMessages } from './unit.js';
import { unitSetting, setUnitSetting } from './settings.js';
import { sendWa } from './wa.js';
import { isMobile, UserError } from './util.js';
import { guestName, istDay, hrs, isCommand, isApprover, log } from './booking.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };

/** The wording to submit to Meta (category Utility). {{n}} are filled in by the app. */
export const GUEST_TPL_TEXT = {
  guest_confirm: 'Jai Hind {{1}},\nYour guest room at {{2}} is confirmed.\nArrival: {{3}}\nDeparture: {{4}}\nYour booking: {{5}}\nWe look forward to welcoming you.',
  guest_change: 'Jai Hind {{1}},\nThere is a change to your guest room booking at {{2}}.\nArrival: {{3}}\nDeparture: {{4}}\nYour booking: {{5}}',
  guest_cancel: 'Jai Hind {{1}},\nYour guest room booking at {{2}} has been cancelled.\nArrival was: {{3}}\nDeparture was: {{4}}',
};

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (day) => `${DOW[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`;
// a time the guest has not given is left out
const when = (d, known) => (known ? `${dayLabel(istDay(d))}, ${hrs(d)}` : dayLabel(istDay(d)));

const DELAYS = [0, 10, 30, 60];
/** The unit's guest WhatsApp settings (cached with the unit's settings). */
export async function guestWaSettings(unit) {
  const delay = Number(await unitSetting(unit, 'guest_wa_delay', '10'));
  return {
    on: (await unitSetting(unit, 'guest_wa')) === 'on',
    delay: DELAYS.includes(delay) ? delay : 10,
    place: (await unitSetting(unit, 'place_name')) || `${unit.name} Officers' Mess`,
  };
}

export async function saveGuestWa(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change this.', 403);
  const place = String(b.place ?? '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (b.place != null && place.length < 3) bad('Enter the name guests know the mess by.');
  if (b.on != null) await setUnitSetting(unit, 'guest_wa', b.on ? 'on' : 'off');
  if (b.delay != null) await setUnitSetting(unit, 'guest_wa_delay', String(DELAYS.includes(Number(b.delay)) ? Number(b.delay) : 10));
  if (b.place != null) await setUnitSetting(unit, 'place_name', place);
  const k = await db();
  await log(k, unit, u, 'wa.settings', b.on != null ? `WhatsApp to guests turned ${b.on ? 'on' : 'off'}` : 'WhatsApp to guests: settings changed');
  return guestWaSettings(unit);
}

const isGuest = (b) => b.kind === 'guest' && b.status === 'confirmed';
const told = (b) => ['sent', 'delivered', 'read'].includes(b.wa_status);
const pageUrl = async (unit, b) => `${(await unitUrl(unit)) || ''}/g/${b.token}`;
const set = async (k, unit, id, row) => bk(k, 'bk_bookings', unit).where({ id }).update(row);

/** Send the confirmation of a booking already claimed as 'sending'. Returns { ok, error }. */
async function sendConfirm(k, unit, b) {
  const s = await guestWaSettings(unit);
  const vars = [guestName(b), s.place, when(b.start_at, b.in_known), when(b.end_at, b.out_known), await pageUrl(unit, b)];
  const r = await sendWa(unit, b.guest_mobile, 'guest_confirm', vars, [], { bookingId: b.id });
  await set(k, unit, b.id, { wa_status: r.ok ? 'sent' : 'failed', wa_sent_at: r.ok ? new Date() : null, wa_error: r.ok ? null : String(r.error).slice(0, 300), wa_due_at: null });
  await log(k, unit, null, r.ok ? 'wa.sent' : 'wa.failed', `${guestName(b)}: confirmation ${r.ok ? 'sent' : `not sent (${r.error})`}`, b.id);
  return r;
}

/** Right after a booking is confirmed: off → 'off'; no mobile → 'no number'; at once → sent now; else due later. */
export async function afterConfirm(unit, id, now = new Date()) {
  const k = await db();
  const b = await bk(k, 'bk_bookings', unit).where({ id }).first();
  if (!b || !isGuest(b)) return null;
  const s = await guestWaSettings(unit);
  if (!isMobile(b.guest_mobile || '')) { await set(k, unit, id, { wa_status: 'no number', wa_due_at: null }); return 'no number'; }
  if (!s.on) { await set(k, unit, id, { wa_status: 'off', wa_due_at: null }); return 'off'; }
  // a unit still setting up (or paused) sends nothing: its Super Admin may be trying it out
  if (unit.status !== 'live') { await set(k, unit, id, { wa_status: 'held', wa_due_at: null }); return 'held'; }
  if (!s.delay) {
    await set(k, unit, id, { wa_status: 'sending', wa_due_at: null, wa_error: null });
    return (await sendConfirm(k, unit, b)).ok ? 'sent' : 'failed';
  }
  await set(k, unit, id, { wa_status: 'scheduled', wa_due_at: new Date(now.getTime() + s.delay * 60e3), wa_sent_at: null, wa_error: null });
  return 'scheduled';
}

/** The dates of a confirmed stay changed: tell the guest if they were told already. */
export async function afterChange(unit, before, now = new Date()) {
  if (!told(before)) return null;
  const k = await db();
  const b = await bk(k, 'bk_bookings', unit).where({ id: before.id }).first();
  if (!isGuest(b) || !isMobile(b.guest_mobile || '') || !(await guestWaSettings(unit)).on) return null;
  if (+new Date(b.start_at) === +new Date(before.start_at) && +new Date(b.end_at) === +new Date(before.end_at) && !!b.in_known === !!before.in_known && !!b.out_known === !!before.out_known) return null;
  const s = await guestWaSettings(unit);
  const r = await sendWa(unit, b.guest_mobile, 'guest_change', [guestName(b), s.place, when(b.start_at, b.in_known), when(b.end_at, b.out_known), await pageUrl(unit, b)], [], { bookingId: b.id });
  await log(k, unit, null, r.ok ? 'wa.sent' : 'wa.failed', `${guestName(b)}: change of dates ${r.ok ? 'sent' : `not sent (${r.error})`}`, b.id);
  return r.ok ? 'sent' : 'failed';
}

/** A confirmed stay was cancelled: tell the guest if they were told; if the confirmation was still due, stop it. */
export async function afterCancel(unit, before) {
  const k = await db();
  if (before.wa_status === 'scheduled') { await set(k, unit, before.id, { wa_status: 'stopped', wa_due_at: null }); return 'stopped'; }
  if (!told(before) || before.kind !== 'guest' || !isMobile(before.guest_mobile || '') || !(await guestWaSettings(unit)).on) return null;
  const s = await guestWaSettings(unit);
  const r = await sendWa(unit, before.guest_mobile, 'guest_cancel', [guestName(before), s.place, when(before.start_at, before.in_known), when(before.end_at, before.out_known)], [], { bookingId: before.id });
  await log(k, unit, null, r.ok ? 'wa.sent' : 'wa.failed', `${guestName(before)}: cancellation ${r.ok ? 'sent' : `not sent (${r.error})`}`, before.id);
  return r.ok ? 'sent' : 'failed';
}

/** Approvers and mess staff: send (or send again) a guest's confirmation now. Claimed first, so never twice at once. */
export async function sendNow(unit, u, b) {
  if (!isApprover(u) && u.role !== 'mess') bad('Only approvers and mess staff can do this.', 403);
  const k = await db();
  const row = await bk(k, 'bk_bookings', unit).where({ id: Number(b.id) }).first();
  if (!row || !isGuest(row)) bad('Only a confirmed guest booking can be sent.', 404);
  if (!isMobile(row.guest_mobile || '')) bad('There is no guest mobile on this booking. Add it with Change dates or details.');
  const n = await bk(k, 'bk_bookings', unit).where({ id: row.id }).where((w) => w.whereNot('wa_status', 'sending').orWhereNull('wa_status')).update({ wa_status: 'sending', wa_due_at: null });
  if (!n) bad('It is being sent right now.', 409);
  const r = await sendConfirm(k, unit, row);
  if (!r.ok) bad(`Not sent: ${r.error}`, 502);
  return { ok: true };
}

/**
 * The background job, every minute: confirmations that are due, in every unit. Each is claimed
 * (scheduled → sending) before it goes, so two servers or a "Send now" never send it twice.
 */
export async function tick(now = new Date(), units = new Map()) {
  const k = await db();
  let sent = 0;
  for (const { id, unit_id: unitId } of await dueGuestMessages(k, now)) {
    if (!units.has(unitId)) units.set(unitId, await k('units').where({ id: unitId }).first());
    const unit = units.get(unitId);
    if (!unit || unit.status !== 'live') { await bk(k, 'bk_bookings', unitId).where({ id }).update({ wa_due_at: null, wa_status: 'held' }); continue; }
    const n = await bk(k, 'bk_bookings', unit).where({ id, wa_status: 'scheduled' }).update({ wa_status: 'sending', wa_due_at: null });
    if (!n) { await bk(k, 'bk_bookings', unit).where({ id }).whereNot('wa_status', 'scheduled').update({ wa_due_at: null }); continue; }
    const b = await bk(k, 'bk_bookings', unit).where({ id }).first();
    if (!isGuest(b) || !(await guestWaSettings(unit)).on) { await set(k, unit, id, { wa_status: isGuest(b) ? 'off' : 'stopped' }); continue; }
    if ((await sendConfirm(k, unit, b)).ok) sent += 1;
  }
  return { sent };
}

let timer = null;
/** Started once by server.js. */
export function startGuestWaWorker() {
  if (timer) return;
  timer = setInterval(() => { tick().catch((e) => console.error('[regidesk] guest WhatsApp', e.message)); }, 60e3);
  timer.unref?.();
}

/** What the booking screen shows about the WhatsApp to the guest. */
export function waOut(b) {
  if (b.kind !== 'guest' || b.status !== 'confirmed') return null;
  const iso = (d) => (d ? new Date(d).toISOString() : null);
  return { status: b.wa_status || null, due: iso(b.wa_due_at), sent: iso(b.wa_sent_at), error: b.wa_error || '' };
}

/** The guest's own page, by the token in the link. Only this unit's bookings. */
export async function guestPage(unit, token) {
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(String(token || ''))) return null;
  const k = await db();
  const b = await bk(k, 'bk_bookings', unit).where({ token }).first();
  if (!b || b.kind !== 'guest' || !['confirmed', 'cancelled'].includes(b.status)) return null;
  const s = await guestWaSettings(unit);
  return { who: guestName(b), place: s.place, status: b.status, arrival: when(b.start_at, b.in_known), departure: when(b.end_at, b.out_known), guests: b.guests, over: new Date(b.end_at) < new Date() };
}
