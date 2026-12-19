// Inviting a guest to ask for a guest room themselves (bk_stay_invites).
//   Anyone who can book a room sends their guest a link, /s/<token>, from their own WhatsApp (wa.me). The guest
//   picks their dates and details there; it comes to Approvals as a request, asked by the officer who invited them,
//   and from then on it is an ordinary request (approval, the confirmation WhatsApp, changes). One request per
//   link; the link works for 1 to 14 days (7 by default).
import crypto from 'node:crypto';
import { db } from './db.js';
import { bk, bkInsert, unitUrl } from './unit.js';
import { mobile10, isMobile, fullName, UserError } from './util.js';
import { seesRooms, stay, istDay, addDays, log } from './booking.js';
import { guestWaSettings } from './guestwa.js';
import { dayText } from './invites.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const iso = (d) => (d ? new Date(d).toISOString() : null);
const mayInvite = (u) => seesRooms(u) && !['viewer'].includes(u?.role);

/** The WhatsApp text for the guest. */
export function stayText(inviter, place, row, base) {
  return [
    `Jai Hind ${row.guest_name},`,
    `${inviter} invites you to stay at ${place}. Choose your dates for a guest room here:`,
    `${base || ''}/s/${row.token}`,
  ].join('\n');
}

const out = (r, wa = '') => ({
  id: r.id, name: r.guest_name, mobile: r.guest_mobile, hint: r.hint || '', expires: iso(r.expires_at), expired: new Date(r.expires_at) < new Date(),
  used: iso(r.used_at), bookingId: r.booking_id || null, wa,
});

/** Make the link for a guest: { name, mobile, hint, days }. Returns the invitation with its WhatsApp text. */
export async function inviteToStay(unit, u, b) {
  if (!mayInvite(u)) bad('Your role cannot book guest rooms.', 403);
  const name = str(b.name, 160);
  if (name.length < 2) bad('Enter the guest’s name.');
  const mobile = mobile10(b.mobile);
  if (!isMobile(mobile)) bad('The guest’s mobile must be 10 digits: the link goes to it on WhatsApp.');
  const days = Number(b.days ?? 7);
  if (!Number.isInteger(days) || days < 1 || days > 14) bad('The link can work for 1 to 14 days.');
  const now = new Date();
  const row = {
    token: crypto.randomBytes(12).toString('base64url').slice(0, 16), guest_name: name, guest_mobile: mobile, hint: str(b.hint, 80) || null,
    expires_at: new Date(now.getTime() + days * 86400e3), invited_by: u.id, invited_name: fullName(u), created_at: now,
  };
  const k = await db();
  const [id] = await bkInsert(k, 'bk_stay_invites', unit, row);
  await log(k, unit, u, 'stay.invite', `${name}: invited to ask for a guest room`);
  const { place } = await guestWaSettings(unit);
  return { invite: out({ ...row, id }, stayText(fullName(u), place, row, await unitUrl(unit))) };
}

/** My last 10 stay invitations (index unit_id, invited_by, created_at), with the WhatsApp text to send again. */
export async function myStayInvites(unit, u) {
  if (!mayInvite(u)) return { invites: [] };
  const k = await db();
  const rows = await bk(k, 'bk_stay_invites', unit).where({ invited_by: u.id }).orderBy('created_at', 'desc').limit(10);
  const { place } = await guestWaSettings(unit);
  const base = rows.length ? await unitUrl(unit) : '';
  return { invites: rows.map((r) => out(r, r.used_at ? '' : stayText(fullName(u), place, r, base))) };
}

async function byToken(k, unit, token) {
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(String(token || ''))) return null;
  return bk(k, 'bk_stay_invites', unit).where({ token }).first();
}

/** What the guest's page shows. Two queries at most: the invitation, then the request it made. */
export async function stayPage(unit, token) {
  const k = await db();
  const r = await byToken(k, unit, token);
  if (!r) return null;
  const booking = r.booking_id ? await bk(k, 'bk_bookings', unit).where({ id: r.booking_id }).first('status', 'start_at', 'end_at', 'guests') : null;
  const { place } = await guestWaSettings(unit);
  return {
    place, name: r.guest_name, mobile: `••••• ${r.guest_mobile.slice(-5)}`, invitedBy: r.invited_name || '', hint: r.hint || '',
    today: istDay(), until: dayText(istDay(r.expires_at)), expired: new Date(r.expires_at) < new Date(),
    booking: booking ? { status: booking.status, inDay: istDay(booking.start_at), outDay: istDay(booking.end_at), guests: booking.guests } : null,
  };
}

/**
 * The guest sends their request: { token, name, inDay, inHm, outDay, outHm, guests, special }. It goes to Approvals
 * as a request for any room, asked by the officer who invited them. Once per link (claimed first, so never twice).
 */
export async function askStay(unit, token, b, now = new Date()) {
  const k = await db();
  const r = await byToken(k, unit, token);
  if (!r) bad('This link is not valid.', 404);
  if (r.used_at) bad('You have already sent your request with this link.', 409);
  if (new Date(r.expires_at) < now) bad('This link has expired. Please ask the officer who invited you for a new one.', 410);
  const st = stay(b, null);
  if (istDay(st.start) < istDay(now)) bad('Arrival cannot be in the past.');
  if (istDay(st.start) > addDays(istDay(now), 365)) bad('Arrival must be within a year.');
  const name = str(b.name, 160) || r.guest_name;
  const guests = Number(b.guests ?? 1);
  if (!Number.isInteger(guests) || guests < 1 || guests > 20) bad('People staying must be 1 to 20.');
  const n = await bk(k, 'bk_stay_invites', unit).where({ id: r.id }).whereNull('used_at').update({ used_at: now });
  if (!n) bad('You have already sent your request with this link.', 409);
  const [bookingId] = await bkInsert(k, 'bk_bookings', unit, {
    room_id: null, kind: 'guest', status: 'requested', guest_name: name, guest_mobile: r.guest_mobile, guests, special: str(b.special, 300) || null,
    start_at: st.start, end_at: st.end, in_known: st.inKnown, out_known: st.outKnown,
    requested_by: r.invited_by, requested_name: `${r.invited_name || 'Officer'} (filled in by the guest)`.slice(0, 160),
    token: crypto.randomBytes(12).toString('base64url').slice(0, 16), source: 'stayinv', created_at: now, updated_at: now,
  });
  await bk(k, 'bk_stay_invites', unit).where({ id: r.id }).update({ booking_id: bookingId });
  await log(k, unit, null, 'room.request', `${name} · any room · filled in by the guest (invited by ${r.invited_name || 'an officer'})`, bookingId);
  return { ok: true };
}
