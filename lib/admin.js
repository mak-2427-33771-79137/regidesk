// Platform admin: the people who run regidesk itself sign in on the platform's own address (/admin) with a
// WhatsApp code, then approve, pause and restore units, and change the platform's settings.
// The first admin comes from PLATFORM_ADMIN_MOBILE (set on the host), the way the domain comes from
// PLATFORM_DOMAIN; after that, admins add each other on the admin page.
// None of these tables is unit-owned. A unit's own data is never read here: only the units list.
import { googleSettings, saveGoogleSettings } from './google.js';
import crypto from 'node:crypto';
import { db } from './db.js';
import { platformSetting, setPlatformSetting, setPlatformDomain, platformDomain } from './platform.js';
import { bk, clearHostCache } from './unit.js';
import { sendWa } from './wa.js';
import { unitModules, setPlatformModule } from './modules.js';
import { mobile10, isMobile, sha, masked, UserError } from './util.js';

export const ADMIN_COOKIE = 'rd_p';
const CODE_LIFE = 10 * 60e3;
const SESSION_DAYS = 30;
const MAX_CODES_PER_HOUR = 5;
const MAX_WRONG = 5;
const PAGE = 50;
const bad = (msg, status = 400) => { throw new UserError(msg, status); };

/** The first admin, from PLATFORM_ADMIN_MOBILE, while the platform has none. */
async function bootstrap(k) {
  const m = mobile10(process.env.PLATFORM_ADMIN_MOBILE);
  if (!isMobile(m)) return;
  if (await k('platform_admins').where({ status: 'active' }).first('id')) return;
  await k('platform_admins').insert({ name: 'Platform admin', mobile: m, status: 'active', created_at: new Date() }).onConflict('mobile').merge({ status: 'active' });
}

/** Step 1: a mobile. A code goes only to an active platform admin; anyone else is told the same thing. */
export async function adminCode(rawMobile, { resend = false, now = new Date() } = {}) {
  const m = mobile10(rawMobile);
  if (!isMobile(m)) bad('Enter your 10-digit mobile number.');
  const k = await db();
  await bootstrap(k);
  const a = await k('platform_admins').where({ mobile: m, status: 'active' }).first();
  if (!a) return { state: 'unknown' };
  const o = await k('platform_otps').where({ mobile: m }).first();
  const fresh = !o?.window_at || now - new Date(o.window_at) > 3600e3;
  if (!fresh && o.sent >= MAX_CODES_PER_HOUR) bad('Too many codes asked for. Try again in an hour.', 429);
  if (o?.expires_at && new Date(o.expires_at) - now > CODE_LIFE - 60e3 && !resend) return { state: 'sent', to: masked(m) };
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const r = await sendWa(null, m, 'otp', [code], [code]);
  if (!r.ok) bad(`The WhatsApp code could not be sent: ${r.error}`, 502);
  const row = { code_hash: sha(`admin:${m}:${code}`), expires_at: new Date(now.getTime() + CODE_LIFE), tries: 0, sent: fresh ? 1 : o.sent + 1, window_at: fresh ? now : o.window_at };
  await k('platform_otps').insert({ mobile: m, ...row }).onConflict('mobile').merge();
  return { state: 'sent', to: masked(m) };
}

/** Step 2: the code. Returns the raw session token for the cookie. */
export async function adminVerify(rawMobile, rawCode, { device = '', now = new Date() } = {}) {
  const m = mobile10(rawMobile);
  const code = String(rawCode || '').replace(/\D/g, '');
  if (!isMobile(m) || code.length !== 6) bad('Enter the 6-digit code.');
  const k = await db();
  const o = await k('platform_otps').where({ mobile: m }).first();
  if (!o?.code_hash || new Date(o.expires_at) < now) bad('The code has expired. Ask for a new one.');
  if (o.tries >= MAX_WRONG) bad('Too many wrong codes. Ask for a new one.', 429);
  if (!crypto.timingSafeEqual(Buffer.from(sha(`admin:${m}:${code}`)), Buffer.from(o.code_hash))) {
    await k('platform_otps').where({ mobile: m }).increment('tries', 1);
    bad('That code is not right.');
  }
  const a = await k('platform_admins').where({ mobile: m, status: 'active' }).first();
  if (!a) bad('This number cannot sign in here.', 403);
  await k('platform_otps').where({ mobile: m }).update({ code_hash: null, expires_at: null });
  const raw = crypto.randomBytes(32).toString('base64url');
  await k('platform_sessions').insert({ admin_id: a.id, token_hash: sha(raw), device: String(device || '').slice(0, 160), created_at: now, last_seen_at: now, expires_at: new Date(now.getTime() + SESSION_DAYS * 86400e3) });
  return raw;
}

/** The signed-in admin, or null. */
export async function adminFromToken(raw, now = new Date()) {
  if (!raw || typeof raw !== 'string' || raw.length > 100) return null;
  const k = await db();
  const s = await k('platform_sessions').where({ token_hash: sha(raw) }).first();
  if (!s || new Date(s.expires_at) < now) return null;
  const a = await k('platform_admins').where({ id: s.admin_id, status: 'active' }).first();
  if (!a) return null;
  if (!s.last_seen_at || now - new Date(s.last_seen_at) > 600e3) await k('platform_sessions').where({ id: s.id }).update({ last_seen_at: now });
  return a;
}

export async function adminSignOut(raw) {
  if (!raw) return;
  const k = await db();
  await k('platform_sessions').where({ token_hash: sha(raw) }).del();
}

// ---- units ----

const STATUSES = ['pending', 'setup', 'live', 'suspended'];
const unitOut = (u) => ({ id: u.id, slug: u.slug, name: u.name, tint: u.tint, status: u.status, createdAt: u.created_at, askedLiveAt: u.asked_live_at, approvedAt: u.approved_at, approvedBy: u.approved_by, reason: u.suspended_reason });

/** One page of units with one status (newest first), plus how many units have each status. 2 queries. */
export async function listUnits({ status = 'pending', before = null } = {}) {
  if (!STATUSES.includes(status)) status = 'pending';
  const k = await db();
  const q = k('units').where({ status }).orderBy('id', 'desc').limit(PAGE + 1); // index (status, id)
  if (Number(before) > 0) q.where('id', '<', Number(before));
  const rows = await q;
  const counts = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  for (const r of await k('units').select('status').count({ n: '*' }).groupBy('status')) counts[r.status] = Number(r.n); // read from the status index only
  return { status, units: rows.slice(0, PAGE).map(unitOut), more: rows.length > PAGE ? rows[PAGE - 1].id : null, counts };
}

/** The unit's Super Admins, for the admin to call before approving. 1 query. */
export async function unitContacts(unitId) {
  const k = await db();
  const rows = await bk(k, 'bk_users', Number(unitId)).where({ role: 'approver', approver_kind: 'super', status: 'active' }).limit(5).select('rank', 'name', 'mobile');
  return rows.map((r) => ({ name: [r.rank, r.name].filter(Boolean).join(' '), mobile: r.mobile }));
}

const MOVES = {
  approve: { from: ['pending', 'setup'], to: 'live' },
  back: { from: ['pending'], to: 'setup' }, // not ready yet: the Super Admin can ask again
  suspend: { from: ['live', 'pending', 'setup'], to: 'suspended' },
  restore: { from: ['suspended'], to: 'live' },
};

/** Change a unit's status. reason is required to pause or send back, and shown to the unit. */
export async function moveUnit(admin, unitId, move, reason = '') {
  const m = MOVES[move] || bad('Unknown change.');
  const why = String(reason || '').trim().slice(0, 300);
  if ((move === 'suspend' || move === 'back') && !why) bad('Say why, in a few words. The unit sees this.');
  const k = await db();
  const u = await k('units').where({ id: Number(unitId) }).first();
  if (!u) bad('That unit is not there any more.', 404);
  if (!m.from.includes(u.status)) bad(`This unit is ${u.status === 'suspended' ? 'paused' : u.status} now. Reload the list.`, 409);
  const row = { status: m.to, suspended_reason: move === 'approve' || move === 'restore' ? null : why };
  if (m.to === 'live' && !u.approved_at) Object.assign(row, { approved_at: new Date(), approved_by: `${admin.name} (${admin.mobile.slice(-4)})` });
  // only if nobody else changed it in the meantime
  const n = await k('units').where({ id: u.id, status: u.status }).update(row);
  if (!n) bad('Someone else changed this unit just now. Reload the list.', 409);
  clearHostCache();
  return unitOut({ ...u, ...row });
}

/** The unit's modules, for the Modules dialog. */
export async function modulesOf(unitId) {
  const k = await db();
  const u = await k('units').where({ id: Number(unitId) }).first();
  if (!u) bad('That unit is not there any more.', 404);
  return unitModules(u);
}
export const allowModule = (unitId, key, allowed) => setPlatformModule(unitId, key, allowed);

// ---- going live, asked by the unit's Super Admin ----

/** Whether new units wait for a platform admin before going live. On unless turned off. */
export async function approvalNeeded() {
  return (await platformSetting('unit_approval')) !== 'off';
}

/** The Super Admin asks for the unit to go live. Needs at least one room. Returns the new status. */
export async function askLive(unit, user, now = new Date()) {
  if (!(user.role === 'approver' && user.approver_kind === 'super')) bad('Only the Super Admin can do this.', 403);
  if (unit.status === 'live') return { status: 'live' };
  if (unit.status === 'pending') return { status: 'pending' };
  if (unit.status !== 'setup') bad('Booking for this unit is paused.', 403);
  const k = await db();
  if (!(await bk(k, 'bk_rooms', unit).first('id'))) bad('Add at least one room first, in the Rooms tab.');
  const to = (await approvalNeeded()) ? 'pending' : 'live';
  const row = { status: to, asked_live_at: now, suspended_reason: null };
  if (to === 'live') Object.assign(row, { approved_at: now, approved_by: 'No approval needed' });
  await k('units').where({ id: unit.id, status: 'setup' }).update(row);
  clearHostCache();
  return { status: to };
}

// ---- platform settings and admins ----

export async function adminSettings() {
  const k = await db();
  const admins = await k('platform_admins').where({ status: 'active' }).orderBy('id').limit(50).select('id', 'name', 'mobile');
  return { domain: await platformDomain(), approval: await approvalNeeded(), admins, ...(await googleSettings()) };
}

export async function saveSettings(admin, b) {
  const by = `${admin.name} (${admin.mobile.slice(-4)})`;
  if (b.domain != null && b.domain !== (await platformDomain())) { await setPlatformDomain(b.domain, by); clearHostCache(); }
  if (b.approval != null) await setPlatformSetting('unit_approval', b.approval ? 'on' : 'off', by);
  await saveGoogleSettings(b, by);
  return adminSettings();
}

export async function addAdmin(b) {
  const m = mobile10(b.mobile);
  const name = String(b.name || '').trim().slice(0, 120);
  if (!name) bad('Enter a name.');
  if (!isMobile(m)) bad('Enter a 10-digit mobile number.');
  const k = await db();
  await k('platform_admins').insert({ name, mobile: m, status: 'active', created_at: new Date() }).onConflict('mobile').merge({ name, status: 'active' });
  return adminSettings();
}

export async function removeAdmin(admin, id) {
  if (Number(id) === admin.id) bad('You cannot remove yourself. Ask another admin.');
  const k = await db();
  await k.transaction(async (trx) => {
    await trx('platform_admins').where({ id: Number(id) }).update({ status: 'removed' });
    await trx('platform_sessions').where({ admin_id: Number(id) }).del();
  });
  return adminSettings();
}
