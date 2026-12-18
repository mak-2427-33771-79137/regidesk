// A unit's own web address (like booking.21sikh.in), next to its sub-address under the platform domain.
//   1. The unit's Super Admin adds it (Settings › Own address). The unit gets two DNS records to add where its
//      domain is registered: a CNAME to its sub-address, and a TXT record that proves the domain is theirs.
//   2. "Check now": the TXT record is looked up. Found → verified: the address now opens the unit, once the
//      platform team has connected it on the hosting (Hostinger: add it to the website, with SSL).
//   3. "Make it the main address": only when https://<address>/api/health answers for this unit. Links in
//      WhatsApp then use it (unitUrl). The sub-address keeps working.
// The platform admin sees each unit's addresses (Units › Addresses) and those waiting to be connected.
import dns from 'node:dns/promises';
import crypto from 'node:crypto';
import { db } from './db.js';
import { normalizeHost, platformDomain, platformSetting } from './platform.js';
import { clearHostCache } from './unit.js';
import { UserError } from './util.js';
import { log } from './booking.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const MAX = 3;
const g = globalThis;
const isSuper = (u) => u?.role === 'approver' && u.approver_kind === 'super';

/** Tests swap the DNS and the web check out. */
export function setDomainChecks({ txt, probe } = {}) { g.__rdTxt = txt; g.__rdProbe = probe; }
const lookupTxt = async (name) => (g.__rdTxt ? g.__rdTxt(name) : (await dns.resolveTxt(name)).map((parts) => parts.join('')));
async function probe(host) {
  if (g.__rdProbe) return g.__rdProbe(host);
  const r = await fetch(`https://${host}/api/health?who=1`, { signal: AbortSignal.timeout(8000), redirect: 'manual' });
  return r.ok ? (await r.json().catch(() => ({}))).unit || null : null;
}

export const TXT_NAME = (host) => `_regidesk.${host}`;
const txtValue = (token) => `regidesk-verify=${token}`;

const domainOut = (d, unit, pd) => ({
  id: d.id, host: d.host, primary: !!d.is_primary, verified: !!d.verified_at,
  verifiedAt: d.verified_at ? new Date(d.verified_at).toISOString() : null,
  state: d.is_primary ? 'main' : d.verified_at ? 'verified' : 'dns',
  records: [
    { type: 'CNAME', name: d.host, value: pd ? `${unit.slug}.${pd}` : '' },
    { type: 'TXT', name: TXT_NAME(d.host), value: txtValue(d.verify_token) },
  ],
});

/** The unit's own addresses. One query on unit_domains(unit_id). */
export async function unitDomains(unit, u) {
  if (!isSuper(u)) bad('Only the Super Admin looks after the unit’s address.', 403);
  const k = await db();
  const pd = await platformDomain();
  const rows = await k('unit_domains').where({ unit_id: unit.id }).orderBy('id');
  return { sub: pd ? `${unit.slug}.${pd}` : '', domains: rows.map((d) => domainOut(d, unit, pd)) };
}

/** Add an address. Not the platform's own domain (old or new), not one another unit uses, at most 3. */
export async function addDomain(unit, u, b) {
  if (!isSuper(u)) bad('Only the Super Admin looks after the unit’s address.', 403);
  const host = normalizeHost(b.host);
  if (!host) bad('Enter a web address like booking.21sikh.in (no https://, no slashes).');
  const pd = await platformDomain();
  const prev = JSON.parse((await platformSetting('domain_previous')) || 'null');
  for (const d of [pd, prev?.domain].filter(Boolean)) if (host === d || host.endsWith(`.${d}`)) bad(`Addresses under ${d} are given by the platform. Use your unit's own domain.`);
  const k = await db();
  const taken = await k('unit_domains').where({ host }).first();
  if (taken) bad(taken.unit_id === unit.id ? 'This address is already added.' : 'Another unit uses this address.', 409);
  const n = Number((await k('unit_domains').where({ unit_id: unit.id }).count('id as n').first())?.n) || 0;
  if (n >= MAX) bad(`A unit can have up to ${MAX} own addresses. Remove one first.`, 409);
  await k('unit_domains').insert({ unit_id: unit.id, host, kind: 'custom', is_primary: false, verify_token: crypto.randomBytes(12).toString('hex'), created_at: new Date() });
  await log(k, unit, u, 'domain.add', `Own address added: ${host}`);
  return unitDomains(unit, u);
}

async function mine(k, unit, id) {
  const d = await k('unit_domains').where({ id: Number(id) || 0, unit_id: unit.id }).first();
  if (!d) bad('That address is not there any more.', 404);
  return d;
}

/** Look up the TXT record now. */
export async function checkDomain(unit, u, b) {
  if (!isSuper(u)) bad('Only the Super Admin looks after the unit’s address.', 403);
  const k = await db();
  const d = await mine(k, unit, b.id);
  if (d.verified_at) return { ...(await unitDomains(unit, u)), found: true };
  let found = false;
  try { found = (await lookupTxt(TXT_NAME(d.host))).some((v) => v.trim() === txtValue(d.verify_token)); } catch { found = false; }
  if (!found) bad(`The TXT record for ${TXT_NAME(d.host)} is not there yet. DNS changes can take up to a few hours; check again later.`, 409);
  await k('unit_domains').where({ id: d.id }).update({ verified_at: new Date() });
  clearHostCache();
  await log(k, unit, u, 'domain.verified', `Own address verified: ${d.host}`);
  return { ...(await unitDomains(unit, u)), found: true };
}

/** Make a verified address the main one, once it opens this unit over https. */
export async function makePrimary(unit, u, b) {
  if (!isSuper(u)) bad('Only the Super Admin looks after the unit’s address.', 403);
  const k = await db();
  const d = await mine(k, unit, b.id);
  if (!d.verified_at) bad('Check the DNS records first.', 409);
  let who = null;
  try { who = await probe(d.host); } catch { who = null; }
  if (who !== unit.slug) bad(`https://${d.host} does not open your unit yet. The platform team still has to connect it on the hosting; you will be able to make it the main address after that.`, 409);
  await k.transaction(async (trx) => {
    await trx('unit_domains').where({ unit_id: unit.id }).update({ is_primary: false });
    await trx('unit_domains').where({ id: d.id, unit_id: unit.id }).update({ is_primary: true });
  });
  clearHostCache();
  await log(k, unit, u, 'domain.primary', `Main address: ${d.host}`);
  return unitDomains(unit, u);
}

/** Remove an address (the unit's Super Admin, or a platform admin with unit = its id). */
export async function removeDomain(unit, u, b) {
  if (u && !isSuper(u)) bad('Only the Super Admin looks after the unit’s address.', 403);
  const k = await db();
  const d = await mine(k, unit, b.id);
  await k('unit_domains').where({ id: d.id, unit_id: unit.id }).del();
  clearHostCache();
  if (u) await log(k, unit, u, 'domain.remove', `Own address removed: ${d.host}`);
  return u ? unitDomains(unit, u) : { ok: true };
}

// ---------------------------------------------------------------- platform admin
/** A unit's addresses, for Units › Addresses. */
export async function adminDomains(unitId) {
  const k = await db();
  const unit = await k('units').where({ id: Number(unitId) || 0 }).first();
  if (!unit) bad('That unit is not there any more.', 404);
  const pd = await platformDomain();
  const rows = await k('unit_domains').where({ unit_id: unit.id }).orderBy('id');
  return { sub: pd ? `${unit.slug}.${pd}` : '', domains: rows.map((d) => domainOut(d, unit, pd)) };
}
/** Verified addresses not yet the main one: those the platform team may still have to connect. Index (verified_at). */
export async function domainsToConnect() {
  const k = await db();
  const rows = await k('unit_domains as d').join('units as u', 'u.id', 'd.unit_id').whereNotNull('d.verified_at').where('d.is_primary', false)
    .orderBy('d.verified_at', 'desc').limit(50).select('d.id', 'd.host', 'd.verified_at', 'u.id as unit_id', 'u.name', 'u.slug');
  return rows.map((r) => ({ id: r.id, host: r.host, unit: r.name, unitId: r.unit_id, slug: r.slug, verifiedAt: new Date(r.verified_at).toISOString() }));
}
export async function adminRemoveDomain(unitId, id) {
  const k = await db();
  const unit = await k('units').where({ id: Number(unitId) || 0 }).first();
  if (!unit) bad('That unit is not there any more.', 404);
  return removeDomain(unit, null, { id });
}
