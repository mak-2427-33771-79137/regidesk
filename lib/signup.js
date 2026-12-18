// Registering a new unit on the platform: the unit's name and address, and its first Super Admin, whose
// mobile is checked with a WhatsApp code. The unit starts in "setup": only its Super Admins can sign in
// (lib/signin.js) and set up rooms and people until it goes live.
import crypto from 'node:crypto';
import { db } from './db.js';
import { bkInsert } from './unit.js';
import { slugProblem, platformDomain } from './platform.js';
import { sendWa } from './wa.js';
import { mobile10, isMobile, sha, masked, fullName, UserError } from './util.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);
const CODE_LIFE = 10 * 60e3;
const MAX_PER_HOUR = 5; // codes to one mobile
const MAX_UNITS_PER_MOBILE = 3; // units one person can register
const TINT = /^#[0-9a-f]{6}$/i;

/** "21 Sikh" → "21sikh" (a suggestion; the person can change it). */
export const suggestSlug = (name) => String(name || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 30);

/** Is this address free? { ok, problem } */
export async function slugFree(slug) {
  const s = String(slug || '').trim().toLowerCase();
  const p = slugProblem(s);
  if (p) return { ok: false, problem: p };
  const k = await db();
  const taken = await k('units').where({ slug: s }).first('id');
  return taken ? { ok: false, problem: 'Another unit already uses this address.' } : { ok: true };
}

function answers(b) {
  const unitName = str(b.unitName, 120); if (unitName.length < 2) bad('Enter your unit’s name.');
  const slug = String(b.slug || '').trim().toLowerCase();
  const p = slugProblem(slug); if (p) bad(p);
  const name = str(b.name, 120); if (!name) bad('Enter your name.');
  const mobile = mobile10(b.mobile); if (!isMobile(mobile)) bad('Enter your 10-digit mobile number.');
  return { unitName, shortName: str(b.shortName, 30) || null, slug, rank: str(b.rank, 30) || null, name, mobile, tint: TINT.test(b.tint || '') ? b.tint : null };
}

/** Step 1: the answers. Sends a code to the Super Admin's WhatsApp. */
export async function startSignup(b, now = new Date()) {
  const a = answers(b);
  const free = await slugFree(a.slug); if (!free.ok) bad(free.problem, 409);
  const k = await db();
  const recent = await k('unit_signups').where({ mobile: a.mobile }).where('created_at', '>', new Date(now - 3600e3)).count('id as n').first();
  if (Number(recent?.n) >= MAX_PER_HOUR) bad('Too many codes asked for. Try again in an hour.', 429);
  const done = await k('unit_signups').where({ mobile: a.mobile }).whereNotNull('unit_id').count('id as n').first();
  if (Number(done?.n) >= MAX_UNITS_PER_MOBILE) bad('This mobile has already registered several units. Please contact us.', 429);
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  const nonce = crypto.randomBytes(16).toString('hex');
  const [id] = await k('unit_signups').insert({ mobile: a.mobile, code_hash: sha(`${nonce}:${code}`), tries: 0, data: JSON.stringify({ ...a, nonce }), created_at: now, expires_at: new Date(now.getTime() + CODE_LIFE) });
  const r = await sendWa(null, a.mobile, 'otp', [code], [code]);
  if (!r.ok) {
    await k('unit_signups').where({ id }).update({ code_hash: null, expires_at: now });
    bad(`The WhatsApp code could not be sent: ${r.error}`, 502);
  }
  return { id, to: masked(a.mobile) };
}

/** Step 2: the code. Creates the unit and its first Super Admin. Returns where to sign in. */
export async function finishSignup(b, now = new Date()) {
  const id = Number(b.id); const code = String(b.code || '').replace(/\D/g, '');
  if (!Number.isInteger(id) || code.length !== 6) bad('Enter the 6-digit code.');
  const k = await db();
  const s = await k('unit_signups').where({ id }).first();
  if (!s || s.unit_id || !s.code_hash || new Date(s.expires_at) < now) bad('The code has expired. Start again.', 410);
  if (s.tries >= 5) bad('Too many wrong codes. Start again.', 429);
  const a = JSON.parse(s.data);
  if (sha(`${a.nonce}:${code}`) !== s.code_hash) {
    await k('unit_signups').where({ id }).increment('tries', 1);
    bad('That code is not right.');
  }
  let unitId;
  try {
    await k.transaction(async (trx) => {
      // claim the sign-up first, so a second tap cannot create a second unit
      const n = await trx('unit_signups').where({ id, unit_id: null }).whereNotNull('code_hash').update({ code_hash: null });
      if (!n) bad('This sign-up has already been used.', 409);
      [unitId] = await trx('units').insert({ slug: a.slug, name: a.unitName, short_name: a.shortName, tint: a.tint, status: 'setup', created_at: now });
      await bkInsert(trx, 'bk_users', unitId, { rank: a.rank, name: a.name, mobile: a.mobile, role: 'approver', approver_kind: 'super', status: 'active', created_at: now });
      await trx('unit_signups').where({ id }).update({ unit_id: unitId });
    });
  } catch (e) {
    if (e.code === 'ER_DUP_ENTRY') bad('Another unit has just taken this address. Start again with another.', 409);
    throw e;
  }
  const pd = await platformDomain();
  return { unitId, slug: a.slug, url: pd ? `https://${a.slug}.${pd}/login` : null, superAdmin: fullName(a) };
}
