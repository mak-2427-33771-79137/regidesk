// Signing in to a unit with a WhatsApp code, as Forefirst Booking does:
// the number is checked first, a code goes only to people the unit has approved, and the phone then
// stays signed in (180 days unless the unit sets otherwise). Everything here is for one unit at a time:
// a person's mobile, code and session in one unit mean nothing in another.
import crypto from 'node:crypto';
import { db } from './db.js';
import { bk, bkInsert } from './unit.js';
import { unitSetting } from './settings.js';
import { sendWa } from './wa.js';
import { mobile10, isMobile, sha, masked, UserError } from './util.js';

export const SESSION_COOKIE = 'rd_s';
const CODE_LIFE = 10 * 60e3;
const MAX_CODES_PER_HOUR = 5;
const MAX_WRONG = 5;

const isSuper = (u) => u.role === 'approver' && u.approver_kind === 'super';

/** Who may sign in to a unit, by its status: live → everyone approved; setting up / waiting → its Super Admins. */
export function unitOpenFor(unit, user) {
  if (unit.status === 'suspended') return false;
  if (unit.status === 'live') return true;
  return isSuper(user);
}

export async function sessionDays(unit) {
  return Math.min(365, Math.max(1, Number(await unitSetting(unit, 'session_days')) || 180));
}

/** Step 1: a mobile number. Sends a code if this unit has approved the person. */
export async function requestCode(unit, rawMobile, { resend = false, now = new Date() } = {}) {
  if (unit.status === 'suspended') throw new UserError('Booking for this unit is paused.', 403);
  const m = mobile10(rawMobile);
  if (!isMobile(m)) throw new UserError('Enter your 10-digit mobile number.');
  const k = await db();
  const u = await bk(k, 'bk_users', unit).where({ mobile: m }).first();
  // no WhatsApp goes to a number the unit has not approved
  if (!u || u.status !== 'active') return { state: u?.status === 'pending' ? 'pending' : 'unknown' };
  if (!unitOpenFor(unit, u)) return { state: 'not_open' };
  const o = await bk(k, 'bk_otps', unit).where({ mobile: m }).first();
  const fresh = !o?.window_at || now - new Date(o.window_at) > 3600e3;
  if (!fresh && o.sent >= MAX_CODES_PER_HOUR) throw new UserError('Too many codes asked for. Try again in an hour.', 429);
  // a code sent less than a minute ago is still on its way: don't send another unless asked
  if (o?.expires_at && new Date(o.expires_at) - now > CODE_LIFE - 60e3 && !resend) return { state: 'sent', to: masked(m) };
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const r = await sendWa(unit, m, 'otp', [code], [code]);
  if (!r.ok) throw new UserError(`The WhatsApp code could not be sent: ${r.error}`, 502);
  const row = { code_hash: sha(`${unit.id}:${m}:${code}`), expires_at: new Date(now.getTime() + CODE_LIFE), tries: 0, sent: fresh ? 1 : o.sent + 1, window_at: fresh ? now : o.window_at };
  if (o) await bk(k, 'bk_otps', unit).where({ mobile: m }).update(row);
  else await bkInsert(k, 'bk_otps', unit, { mobile: m, ...row });
  return { state: 'sent', to: masked(m) };
}

/** Step 2: the 6-digit code. Returns { user, token }: the token goes in the session cookie. */
export async function verifyCode(unit, rawMobile, rawCode, { device = '', now = new Date() } = {}) {
  const m = mobile10(rawMobile);
  const code = String(rawCode || '').replace(/\D/g, '');
  if (!isMobile(m) || code.length !== 6) throw new UserError('Enter the 6-digit code.');
  const k = await db();
  const o = await bk(k, 'bk_otps', unit).where({ mobile: m }).first();
  if (!o?.code_hash || new Date(o.expires_at) < now) throw new UserError('The code has expired. Ask for a new one.');
  if (o.tries >= MAX_WRONG) throw new UserError('Too many wrong codes. Ask for a new one.', 429);
  const ok = crypto.timingSafeEqual(Buffer.from(sha(`${unit.id}:${m}:${code}`)), Buffer.from(o.code_hash));
  if (!ok) {
    await bk(k, 'bk_otps', unit).where({ mobile: m }).increment('tries', 1);
    throw new UserError('That code is not right.');
  }
  const u = await bk(k, 'bk_users', unit).where({ mobile: m, status: 'active' }).first();
  if (!u || !unitOpenFor(unit, u)) throw new UserError('This number cannot sign in here.', 403);
  await bk(k, 'bk_otps', unit).where({ mobile: m }).update({ code_hash: null, expires_at: null });
  const token = await startSession(unit, u, device, now);
  return { user: u, token };
}

export async function startSession(unit, user, device = '', now = new Date()) {
  const k = await db();
  const raw = crypto.randomBytes(32).toString('base64url');
  const expires = new Date(now.getTime() + (await sessionDays(unit)) * 86400e3);
  await bkInsert(k, 'bk_sessions', unit, { user_id: user.id, token_hash: sha(raw), device: String(device || '').slice(0, 160), created_at: now, last_seen_at: now, expires_at: expires });
  await bk(k, 'bk_users', unit).where({ id: user.id }).update({ last_seen_at: now });
  return raw;
}

/** The signed-in person for this unit, or null. A session from another unit is never accepted. */
export async function userFromToken(unit, raw, now = new Date()) {
  if (!raw || typeof raw !== 'string' || raw.length > 100) return null;
  const k = await db();
  const s = await bk(k, 'bk_sessions', unit).where({ token_hash: sha(raw) }).first();
  if (!s || new Date(s.expires_at) < now) return null;
  const u = await bk(k, 'bk_users', unit).where({ id: s.user_id }).first();
  if (!u || u.status !== 'active' || !unitOpenFor(unit, u)) return null;
  // last seen, at most every 10 minutes (saves a write on every visit)
  if (!s.last_seen_at || now - new Date(s.last_seen_at) > 600e3) {
    await bk(k, 'bk_sessions', unit).where({ id: s.id }).update({ last_seen_at: now });
    await bk(k, 'bk_users', unit).where({ id: u.id }).update({ last_seen_at: now });
  }
  return { ...u, sessionId: s.id };
}

export async function endSession(unit, raw) {
  if (!raw) return;
  const k = await db();
  await bk(k, 'bk_sessions', unit).where({ token_hash: sha(raw) }).del();
}

/** What the browser is told about the signed-in person (no mobile in full, nothing internal). */
export const userOut = (u) => u && { id: u.id, rank: u.rank, name: u.name, role: u.role, approverKind: u.approver_kind, mobile: masked(u.mobile), googleEmail: u.google_sub ? (u.google_email || 'Google account') : '' };
