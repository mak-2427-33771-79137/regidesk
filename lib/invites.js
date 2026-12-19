// Invitations to a mess function (a dinner, Raising Day, a lunch): bk_invites and their guests, bk_invitees.
//   Made by the CO, 2IC, Super Admin and mess staff. If the invitation allows it, any officer adds their own
//   guests too, and sees only those.
//   Sent from the sender's own WhatsApp: a wa.me link with the text below, one tap per guest (no Meta template).
//   Each guest has their own link, /i/<token>, with no sign-in. On it they reply Coming or Not coming, how many,
//   and (if the invitation offers it) ask for a guest room: that ask goes to Approvals as a request.
//   Replies close at the end of the reply-by day (IST), or when the function starts.
import crypto from 'node:crypto';
import { db } from './db.js';
import { bk, bkInsert, unitUrl } from './unit.js';
import { mobile10, isMobile, fullName, UserError } from './util.js';
import { isCommand, istDay, istHm, fromIst, isDay, isHm, addDays, log } from './booking.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };
const iso = (d) => (d ? new Date(d).toISOString() : null);
const newToken = () => crypto.randomBytes(12).toString('base64url').slice(0, 16);

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** 2027-01-09 → Sat 9 Jan */
export const dayText = (day) => `${DOW[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`;
/** 19:30 → 7:30 pm */
export const hmText = (hm) => { const [h, m] = hm.split(':').map(Number); return `${h % 12 || 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`; };
const whenText = (d) => `${dayText(istDay(d))}, ${hmText(istHm(d))}`;

/** CO, 2IC, Super Admin and mess staff make invitations and see every guest. */
export const organises = (u) => isCommand(u) || u?.role === 'mess';
const officerLike = (u) => ['officer', 'approver'].includes(u?.role);
const mayAdd = (u, inv) => organises(u) || (officerLike(u) && !!inv.officers_add);

/** Replies are open until the end of the reply-by day (IST) and never after the function starts. */
export function repliesOpen(inv, now = new Date()) {
  if (inv.status !== 'open') return false;
  if (now >= new Date(inv.starts_at)) return false;
  return !inv.reply_by || istDay(now) <= inv.reply_by;
}

/** The WhatsApp text for one guest. */
export function inviteText(unitName, inv, g, base) {
  return [
    `Jai Hind ${g.name},`,
    inv.host_line || `You are invited by ${unitName}.`,
    `*${inv.title}*`,
    [whenText(inv.starts_at), inv.venue].filter(Boolean).join(' · '),
    inv.dress ? `Dress: ${inv.dress}` : '',
    `Please reply${inv.reply_by ? ` by ${dayText(inv.reply_by)}` : ''}:`,
    `${base || ''}/i/${g.token}`,
  ].filter(Boolean).join('\n');
}

function inviteOut(inv, counts) {
  return {
    id: inv.id, title: inv.title, starts: iso(inv.starts_at), day: istDay(inv.starts_at), hm: istHm(inv.starts_at), when: whenText(inv.starts_at),
    venue: inv.venue || '', dress: inv.dress || '', hostLine: inv.host_line || '', replyBy: inv.reply_by || '',
    replyByText: inv.reply_by ? dayText(inv.reply_by) : '', offerRoom: !!inv.offer_room, officersAdd: !!inv.officers_add,
    status: inv.status, over: new Date(inv.starts_at) < new Date(), open: repliesOpen(inv), madeBy: inv.made_name || '',
    counts: counts || { guests: 0, yes: 0, no: 0, waiting: 0, notSent: 0, people: 0, rooms: 0 },
  };
}

function guestOut(g) {
  return {
    id: g.id, name: g.name, mobile: g.mobile || '', people: g.people, token: g.token, sent: iso(g.sent_at), sentBy: g.sent_name || '',
    reply: g.reply || '', coming: g.coming, note: g.note || '', roomIn: g.room_in || '', roomOut: g.room_out || '', bookingId: g.booking_id || null,
    replied: iso(g.replied_at), markedBy: g.replied_name || '', addedBy: g.added_name || '', addedById: g.added_by || null,
  };
}

function tally(rows) {
  const c = { guests: 0, yes: 0, no: 0, waiting: 0, notSent: 0, people: 0, rooms: 0 };
  for (const g of rows) {
    c.guests += 1;
    if (g.reply === 'yes') { c.yes += 1; c.people += g.coming; if (g.room_in) c.rooms += 1; } else if (g.reply === 'no') c.no += 1;
    else if (g.sent_at || !g.mobile) c.waiting += 1;
    else c.notSent += 1;
  }
  return c;
}

async function inviteRow(k, unit, id) {
  const inv = await bk(k, 'bk_invites', unit).where({ id: int(id) }).first();
  if (!inv) bad('Invitation not found.', 404);
  return inv;
}

/**
 * The invitations of the last 60 days and to come. Organisers see every one; officers see the open ones they
 * may add guests to, with only their own guests counted. Two queries: invitations (unit_id, starts_at), then
 * their guests (unit_id, invite_id).
 */
export async function inviteList(unit, u) {
  if (!organises(u) && !officerLike(u)) bad('Your role cannot see invitations.', 403);
  const k = await db();
  const q = bk(k, 'bk_invites', unit).where('starts_at', '>', new Date(Date.now() - 60 * 86400e3)).orderBy('starts_at').limit(60);
  if (!organises(u)) q.where({ officers_add: true, status: 'open' });
  const list = await q;
  const ids = list.map((x) => x.id);
  const gq = ids.length ? bk(k, 'bk_invitees', unit).whereIn('invite_id', ids).select('invite_id', 'reply', 'coming', 'sent_at', 'mobile', 'room_in', 'added_by') : null;
  if (gq && !organises(u)) gq.where({ added_by: u.id });
  const guests = gq ? await gq : [];
  return {
    organiser: organises(u),
    invites: list.map((inv) => inviteOut(inv, tally(guests.filter((g) => g.invite_id === inv.id)))),
  };
}

/** One invitation and its guests (an officer: only their own), with each guest's WhatsApp text. */
export async function inviteGet(unit, u, b) {
  const k = await db();
  const inv = await inviteRow(k, unit, b.id);
  if (!organises(u) && !(mayAdd(u, inv) && inv.status === 'open')) bad('Invitation not found.', 404);
  const q = bk(k, 'bk_invitees', unit).where({ invite_id: inv.id }).orderBy('name').limit(1000);
  if (!organises(u)) q.where({ added_by: u.id });
  const rows = await q;
  const base = await unitUrl(unit);
  return {
    invite: inviteOut(inv, tally(rows)),
    guests: rows.map((g) => ({ ...guestOut(g), wa: g.mobile ? inviteText(unit.name, inv, g, base) : '' })),
    organiser: organises(u), mayAdd: mayAdd(u, inv) && inv.status === 'open',
  };
}

/** Make or change an invitation (organisers). */
export async function saveInvite(unit, u, b) {
  if (!organises(u)) bad('Only the CO, 2IC, Super Admin and mess staff can make invitations.', 403);
  const title = str(b.title, 120);
  if (title.length < 3) bad('Enter what the invitation is for, e.g. Raising Day Dinner.');
  if (!isDay(b.day)) bad('Choose the date.');
  if (!isHm(b.hm)) bad('Choose the time.');
  const starts = fromIst(b.day, b.hm);
  const replyBy = b.replyBy ? String(b.replyBy) : '';
  if (replyBy && !isDay(replyBy)) bad('Choose the reply-by date.');
  if (replyBy && replyBy > b.day) bad('The reply-by date must be on or before the function.');
  const row = {
    title, starts_at: starts, venue: str(b.venue, 120) || null, dress: str(b.dress, 80) || null, host_line: str(b.hostLine, 300) || null,
    reply_by: replyBy || null, offer_room: !!b.offerRoom, officers_add: !!b.officersAdd, updated_at: new Date(),
  };
  const k = await db();
  if (int(b.id)) {
    const inv = await inviteRow(k, unit, b.id);
    if (inv.status !== 'open') bad('This invitation has been cancelled.', 409);
    await bk(k, 'bk_invites', unit).where({ id: inv.id }).update(row);
    await log(k, unit, u, 'invite.edit', `${title} · ${dayText(b.day)}`);
    return { id: inv.id };
  }
  if (starts < new Date()) bad('That time has already passed.');
  const [id] = await bkInsert(k, 'bk_invites', unit, { ...row, status: 'open', made_by: u.id, made_name: fullName(u), created_at: new Date() });
  await log(k, unit, u, 'invite.make', `${title} · ${dayText(b.day)}`);
  return { id };
}

/** Cancel an invitation (organisers). Guests who were sent it are not told by the app: send them a word yourself. */
export async function cancelInvite(unit, u, b) {
  if (!organises(u)) bad('Only the CO, 2IC, Super Admin and mess staff can cancel an invitation.', 403);
  const k = await db();
  const inv = await inviteRow(k, unit, b.id);
  await bk(k, 'bk_invites', unit).where({ id: inv.id }).update({ status: 'cancelled', updated_at: new Date() });
  await log(k, unit, u, 'invite.cancel', inv.title);
  return { ok: true };
}

/** Lines pasted from a list: "Col R K Singh, 98720 11045, 2" or a name and a mobile on one line. */
export function parseGuestLines(text) {
  return String(text || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const m = line.match(/(\+?91[\s-]?)?[6-9](?:[\s-]?\d){9}/);
    const mobile = m ? mobile10(m[0]) : '';
    let rest = m ? (line.slice(0, m.index) + ' ' + line.slice(m.index + m[0].length)) : line;
    const n = rest.match(/(?:^|[\s,;])(\d{1,2})\s*$/);
    const people = n ? Number(n[1]) : 1;
    if (n) rest = rest.slice(0, n.index);
    return { name: rest.replace(/[,;\t]+/g, ' ').replace(/\s+/g, ' ').trim(), mobile, people };
  });
}

/**
 * Add guests: one ({ name, mobile, people }) or many ({ guests: [...] } or { lines: pasted text }). A mobile already
 * on this invitation is not added twice. At most 300 at a time. Queries: the invitation, its mobiles, one insert.
 */
export async function addInvitees(unit, u, b) {
  const k = await db();
  const inv = await inviteRow(k, unit, b.inviteId);
  if (!mayAdd(u, inv)) bad('Only the CO, 2IC, Super Admin and mess staff can add guests to this invitation.', 403);
  if (inv.status !== 'open') bad('This invitation has been cancelled.', 409);
  const list = b.lines != null ? parseGuestLines(b.lines) : Array.isArray(b.guests) ? b.guests : [b];
  if (!list.length) bad('Enter a guest.');
  if (list.length > 300) bad('Add at most 300 guests at a time.');
  const rows = list.map((x, i) => {
    const name = str(x.name, 160);
    const at = list.length > 1 ? ` (line ${i + 1})` : '';
    if (name.length < 2) bad(`Enter the guest’s name${at}.`);
    const mobile = x.mobile ? mobile10(x.mobile) : '';
    if (mobile && !isMobile(mobile)) bad(`The mobile must be 10 digits${at}.`);
    const people = Number(x.people ?? 1);
    if (!Number.isInteger(people) || people < 1 || people > 20) bad(`People must be 1 to 20${at}.`);
    return { name, mobile: mobile || null, people };
  });
  const have = new Set((await bk(k, 'bk_invitees', unit).where({ invite_id: inv.id }).whereNotNull('mobile').pluck('mobile')));
  const now = new Date();
  const fresh = [];
  for (const r of rows) {
    if (r.mobile && have.has(r.mobile)) continue;
    if (r.mobile) have.add(r.mobile);
    fresh.push({ ...r, invite_id: inv.id, token: newToken(), coming: 0, added_by: u.id, added_name: fullName(u), created_at: now, updated_at: now });
  }
  if (fresh.length) await bkInsert(k, 'bk_invitees', unit, fresh);
  if (fresh.length) await log(k, unit, u, 'invite.guests', `${inv.title}: ${fresh.length} guest${fresh.length > 1 ? 's' : ''} added`);
  return { added: fresh.length, skipped: rows.length - fresh.length };
}

/** Copy the guests of another invitation (organisers), e.g. last year's Raising Day. Replies are not copied. */
export async function copyInvitees(unit, u, b) {
  if (!organises(u)) bad('Only the CO, 2IC, Super Admin and mess staff can copy a guest list.', 403);
  const k = await db();
  await inviteRow(k, unit, b.fromId);
  const from = await bk(k, 'bk_invitees', unit).where({ invite_id: int(b.fromId) }).orderBy('name').limit(300).select('name', 'mobile', 'people');
  if (!from.length) bad('That invitation has no guests.');
  return addInvitees(unit, u, { inviteId: b.inviteId, guests: from });
}

async function guestRow(k, unit, u, id) {
  const g = await bk(k, 'bk_invitees', unit).where({ id: int(id) }).first();
  if (!g) bad('Guest not found.', 404);
  if (!organises(u) && g.added_by !== u.id) bad('Guest not found.', 404);
  return g;
}

/** Take a guest off the list (organisers, or the officer who added them). */
export async function removeInvitee(unit, u, b) {
  const k = await db();
  const g = await guestRow(k, unit, u, b.id);
  await bk(k, 'bk_invitees', unit).where({ id: g.id }).del();
  await log(k, unit, u, 'invite.guest.remove', g.name);
  return { ok: true };
}

/** The sender opened WhatsApp for this guest: marked sent (the first time). */
export async function markSent(unit, u, b) {
  const k = await db();
  const g = await guestRow(k, unit, u, b.id);
  if (!g.sent_at) await bk(k, 'bk_invitees', unit).where({ id: g.id }).update({ sent_at: new Date(), sent_name: fullName(u), updated_at: new Date() });
  return { ok: true };
}

/** Organisers mark a reply that came another way (a call, a card by hand). Works after replies close. */
export async function markReply(unit, u, b) {
  if (!organises(u)) bad('Only the CO, 2IC, Super Admin and mess staff can mark a reply.', 403);
  const k = await db();
  const g = await guestRow(k, unit, u, b.id);
  const reply = ['yes', 'no'].includes(b.reply) ? b.reply : null;
  const coming = reply === 'yes' ? Number(b.coming ?? g.people) : 0;
  if (reply === 'yes' && (!Number.isInteger(coming) || coming < 1 || coming > 20)) bad('People coming must be 1 to 20.');
  await bk(k, 'bk_invitees', unit).where({ id: g.id }).update({ reply, coming, replied_at: reply ? new Date() : null, replied_name: reply ? fullName(u) : null, updated_at: new Date() });
  return { ok: true };
}

// ---------------------------------------------------------------- the guest's own link, /i/<token>

async function byToken(k, unit, token) {
  if (!/^[A-Za-z0-9_-]{8,24}$/.test(String(token || ''))) return null;
  const g = await bk(k, 'bk_invitees', unit).where({ token }).first();
  if (!g) return null;
  const inv = await bk(k, 'bk_invites', unit).where({ id: g.invite_id }).first();
  return inv ? { g, inv } : null;
}

/** What the guest's page shows. Three queries at most: the guest, the invitation, a room request. */
export async function invitePage(unit, token) {
  const k = await db();
  const hit = await byToken(k, unit, token);
  if (!hit) return null;
  const { g, inv } = hit;
  const room = g.booking_id ? await bk(k, 'bk_bookings', unit).where({ id: g.booking_id }).first('status', 'start_at', 'end_at') : null;
  return {
    unitName: unit.name, title: inv.title, when: whenText(inv.starts_at), day: istDay(inv.starts_at), venue: inv.venue || '', dress: inv.dress || '', hostLine: inv.host_line || '',
    replyBy: inv.reply_by ? dayText(inv.reply_by) : '', offerRoom: !!inv.offer_room, cancelled: inv.status === 'cancelled', open: repliesOpen(inv),
    name: g.name, people: g.people, reply: g.reply || '', coming: g.coming, note: g.note || '', roomIn: g.room_in || '', roomOut: g.room_out || '',
    room: room ? { status: room.status, inDay: istDay(room.start_at), outDay: istDay(room.end_at) } : null,
    replied: iso(g.replied_at),
  };
}

/**
 * The guest replies on their link: { token, reply: 'yes' | 'no', coming, note, room: { inDay, outDay } }.
 * A room ask becomes a request in Approvals (asked by the officer who added the guest); a later change of dates
 * changes that request while it waits; "not coming" withdraws it while it waits. A confirmed room is left alone.
 */
export async function replyInvite(unit, token, b, now = new Date()) {
  const k = await db();
  const hit = await byToken(k, unit, token);
  if (!hit) bad('This invitation link is not valid.', 404);
  const { g, inv } = hit;
  if (inv.status !== 'open') bad('This function has been cancelled.', 409);
  if (!repliesOpen(inv, now)) bad('Replies for this invitation have closed. Please call the mess.', 409);
  const reply = b.reply === 'yes' ? 'yes' : b.reply === 'no' ? 'no' : null;
  if (!reply) bad('Choose Coming or Not coming.');
  const coming = reply === 'yes' ? Number(b.coming ?? 1) : 0;
  if (reply === 'yes' && (!Number.isInteger(coming) || coming < 1 || coming > g.people)) bad(g.people > 1 ? `You can say 1 to ${g.people} people.` : 'This invitation is for one person.');
  const note = str(b.note, 300) || null;
  let roomIn = null; let roomOut = null;
  const wantsRoom = reply === 'yes' && inv.offer_room && b.room && (b.room.inDay || b.room.outDay);
  if (wantsRoom) {
    roomIn = String(b.room.inDay || ''); roomOut = String(b.room.outDay || '');
    if (!isDay(roomIn) || !isDay(roomOut)) bad('Choose the arrival and departure dates for the guest room.');
    if (roomOut <= roomIn) bad('Departure must be after arrival.');
    if (roomIn < istDay(now)) bad('Arrival cannot be in the past.');
    const fn = istDay(inv.starts_at);
    if (roomIn > fn || roomOut < fn || roomIn < addDays(fn, -7) || roomOut > addDays(fn, 7)) bad('The guest room is for the days around the function (up to a week either side).');
  }
  let bookingId = g.booking_id || null;
  const booking = bookingId ? await bk(k, 'bk_bookings', unit).where({ id: bookingId }).first() : null;
  const waiting = booking?.status === 'requested';
  const stayFields = roomIn ? { start_at: fromIst(roomIn, '12:00'), end_at: fromIst(roomOut, '10:00'), in_known: false, out_known: false, guests: coming } : null;
  if (roomIn && waiting) {
    await bk(k, 'bk_bookings', unit).where({ id: booking.id, status: 'requested' }).update({ ...stayFields, special: note, updated_at: now });
  } else if (roomIn && (!booking || ['cancelled', 'rejected'].includes(booking.status))) {
    [bookingId] = await bkInsert(k, 'bk_bookings', unit, {
      room_id: null, kind: 'guest', status: 'requested', guest_name: g.name, guest_mobile: g.mobile || null, special: note, ...stayFields,
      requested_by: g.added_by || null, requested_name: `${g.name} (guest of ${inv.title}${g.added_name ? `, invited by ${g.added_name}` : ''})`.slice(0, 160),
      token: newToken(), source: 'invite', created_at: now, updated_at: now,
    });
    await log(k, unit, null, 'room.request', `${g.name} · any room · asked on the ${inv.title} invitation`, bookingId);
  } else if (!roomIn && waiting) {
    await bk(k, 'bk_bookings', unit).where({ id: booking.id, status: 'requested' }).update({ status: 'cancelled', reason: 'The guest no longer needs it', updated_at: now });
    await log(k, unit, null, 'room.cancel', `${g.name}: guest room ask withdrawn on the ${inv.title} invitation`, booking.id);
  }
  const keep = booking?.status === 'confirmed';
  await bk(k, 'bk_invitees', unit).where({ id: g.id }).update({
    reply, coming, note, room_in: keep ? g.room_in : roomIn, room_out: keep ? g.room_out : roomOut, booking_id: bookingId,
    replied_at: now, replied_name: null, updated_at: now,
  });
  return { ok: true, roomKept: keep && (roomIn !== g.room_in || roomOut !== g.room_out) };
}
