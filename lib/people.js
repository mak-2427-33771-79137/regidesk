// Who may use a unit's booking: the people list for the CO, 2IC and Super Admin, and access requests
// from the sign-in page. Like Forefirst Booking's admin › Booking › People, made per unit.
import { db } from './db.js';
import { bk, bkInsert } from './unit.js';
import { unitSetting } from './settings.js';
import { mobile10, isMobile, masked, fullName, UserError } from './util.js';
import { isCommand, log } from './booking.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const int = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null; };

export const ROLES = ['officer', 'approver', 'mess', 'viewer', 'jazz', 'pipe', 'bandnco', 'pri'];
export const KINDS = ['co', '2ic', 'super', 'other'];
const HIGH = ['co', '2ic', 'super'];
const isSuper = (u) => u?.role === 'approver' && u.approver_kind === 'super';
const isHigh = (p) => p?.role === 'approver' && HIGH.includes(p.approver_kind);
const MAX_PENDING = 200; // a unit's waiting list never grows past this (keeps the sign-in page from being misused)

const personOut = (p, full) => ({
  id: p.id, rank: p.rank || '', name: p.name, role: p.role, kind: p.approver_kind || null, status: p.status,
  mobile: full ? p.mobile : masked(p.mobile), lastSeen: p.last_seen_at ? new Date(p.last_seen_at).toISOString() : null,
  askedAt: p.requested_at ? new Date(p.requested_at).toISOString() : null,
});

/** Everyone in the unit except those removed or refused: one query on (unit_id, status, role). */
export async function people(unit, u) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can see the people list.', 403);
  const k = await db();
  const rows = await bk(k, 'bk_users', unit).whereIn('status', ['active', 'pending']).orderBy([{ column: 'status', order: 'desc' }, { column: 'name' }]);
  return { people: rows.map((p) => personOut(p, true)), me: u.id, super: isSuper(u) };
}

/** Add a person, or change one. Only the Super Admin gives or takes the CO, 2IC and Super Admin roles. */
export async function savePerson(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change the people list.', 403);
  const name = str(b.name, 120); if (!name) bad('Enter the name.');
  const m = mobile10(b.mobile); if (!isMobile(m)) bad('The mobile must be 10 digits.');
  const role = ROLES.includes(b.role) ? b.role : bad('Choose a role.');
  const kind = role === 'approver' ? (KINDS.includes(b.kind) ? b.kind : bad('Choose which approver.')) : null;
  const k = await db();
  const id = int(b.id);
  const was = id ? await bk(k, 'bk_users', unit).where({ id }).first() : null;
  if (id && !was) bad('Person not found.', 404);
  const after = { role, approver_kind: kind };
  if (!isSuper(u) && (isHigh(after) || isHigh(was))) bad('Only the Super Admin can make someone CO, 2IC or Super Admin, or change them.', 403);
  if (was && was.id === u.id && isSuper(u) && !isSuper(after)) await keepOneSuper(k, unit, u.id);
  const same = await bk(k, 'bk_users', unit).where({ mobile: m }).first();
  if (same && same.id !== id && ['active', 'pending'].includes(same.status)) bad(`${fullName(same)} already has this mobile number.`, 409);
  const row = { rank: str(b.rank, 30) || null, name, mobile: m, ...after };
  if (was) {
    await bk(k, 'bk_users', unit).where({ id }).update(row);
    await log(k, unit, u, 'people.edit', `${fullName(row)} · ${roleText(row)}`);
    return { id };
  }
  if (same) { // someone removed or refused earlier: bring them back
    await bk(k, 'bk_users', unit).where({ id: same.id }).update({ ...row, status: 'active', removed_by: null });
    await log(k, unit, u, 'people.add', `${fullName(row)} · ${roleText(row)}`);
    return { id: same.id };
  }
  const [newId] = await bkInsert(k, 'bk_users', unit, { ...row, status: 'active', created_at: new Date() });
  await log(k, unit, u, 'people.add', `${fullName(row)} · ${roleText(row)}`);
  return { id: newId };
}

async function keepOneSuper(k, unit, exceptId) {
  const n = await bk(k, 'bk_users', unit).where({ role: 'approver', approver_kind: 'super', status: 'active' }).whereNot({ id: exceptId }).count('id as n').first();
  if (!Number(n?.n)) bad('The unit needs at least one Super Admin. Make someone else Super Admin first.', 409);
}

export const roleText = (p) => (p.role === 'approver' ? { co: 'CO', '2ic': '2IC', super: 'Super Admin', other: 'Approver' }[p.approver_kind] || 'Approver'
  : { officer: 'Officer', mess: 'Mess staff', viewer: 'View only', jazz: 'Jazz Band staff', pipe: 'Pipe Band staff', bandnco: 'Band NCO', pri: 'PRI clerk' }[p.role] || p.role);

/** Take someone off: they are signed out everywhere at once. Nobody removes themselves. */
export async function removePerson(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can remove people.', 403);
  const k = await db();
  const p = await bk(k, 'bk_users', unit).where({ id: int(b.id) }).whereIn('status', ['active', 'pending']).first();
  if (!p) bad('Person not found.', 404);
  if (p.id === u.id) bad('You cannot remove yourself.', 409);
  if (isHigh(p) && !isSuper(u)) bad('Only the Super Admin can remove the CO, 2IC or a Super Admin.', 403);
  await bk(k, 'bk_users', unit).where({ id: p.id }).update({ status: p.status === 'pending' ? 'refused' : 'removed', removed_by: 'command' });
  await bk(k, 'bk_sessions', unit).where({ user_id: p.id }).del();
  await log(k, unit, u, p.status === 'pending' ? 'people.refuse' : 'people.remove', fullName(p));
  return { ok: true };
}

/** Approve someone who asked for access, with the role to give (never higher than an approver). */
export async function approvePerson(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can approve people.', 403);
  const role = ['officer', 'mess', 'viewer'].includes(b.role) ? b.role : 'officer';
  const k = await db();
  const n = await bk(k, 'bk_users', unit).where({ id: int(b.id), status: 'pending' }).update({ status: 'active', role, approver_kind: null });
  if (!n) bad('This request has already been dealt with.', 409);
  const p = await bk(k, 'bk_users', unit).where({ id: int(b.id) }).first();
  await log(k, unit, u, 'people.approve', `${fullName(p)} · ${roleText(p)}`);
  return { ok: true };
}

/**
 * From the sign-in page, before anyone is signed in: put a number on the unit's waiting list.
 * The answer never says whether a number was refused before.
 */
export async function requestAccess(unit, b) {
  if (unit.status === 'suspended') bad('Booking for this unit is paused.', 403);
  if ((await unitSetting(unit, 'access_mode', 'open')) === 'closed') bad('This unit adds people itself. Please ask your booking officer to add you.', 403);
  const m = mobile10(b.mobile); if (!isMobile(m)) bad('Enter your 10-digit mobile number.');
  const name = str(b.name, 120); if (!name) bad('Enter your name.');
  const k = await db();
  const ex = await bk(k, 'bk_users', unit).where({ mobile: m }).first();
  if (ex?.status === 'active') return { state: 'active' };
  if (ex?.status === 'pending' || ex?.status === 'refused') return { state: 'pending' };
  const waiting = await bk(k, 'bk_users', unit).where({ status: 'pending' }).count('id as n').first();
  if (Number(waiting?.n) >= MAX_PENDING) bad('Too many requests are waiting. Please ask your booking officer.', 429);
  const row = { rank: str(b.rank, 30) || null, name, mobile: m, role: 'officer', approver_kind: null, status: 'pending', requested_at: new Date() };
  if (ex) await bk(k, 'bk_users', unit).where({ id: ex.id }).update(row);
  else await bkInsert(k, 'bk_users', unit, { ...row, created_at: new Date() });
  await log(k, unit, null, 'people.ask', `${fullName(row)} (${masked(m)})`);
  return { state: 'pending' };
}
