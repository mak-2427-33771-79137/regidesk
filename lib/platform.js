// Platform settings, kept in memory for up to 60 seconds and cleared on every change.
// The platform's web address (domain) is a setting, never written into the code: on first start it
// takes PLATFORM_DOMAIN from the environment, after that it is changed in Platform admin.
import { db } from './db.js';

const TTL = 60e3;
const g = globalThis;
g.__rdPlat ||= new Map();

export async function platformSetting(key) {
  const hit = g.__rdPlat.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const k = await db();
  const row = await k('platform_settings').where({ key }).first();
  const v = row ? row.value : null;
  g.__rdPlat.set(key, { v, at: Date.now() });
  return v;
}

export async function setPlatformSetting(key, value, by = null) {
  const k = await db();
  await k('platform_settings').insert({ key, value, updated_at: new Date(), updated_by: by }).onConflict('key').merge();
  g.__rdPlat.delete(key);
}

export function clearPlatformCache() { g.__rdPlat.clear(); }

/** A host name as typed or sent by a browser → bare lower-case host, or '' if it is not a valid one. */
export function normalizeHost(h) {
  const s = String(h || '').trim().toLowerCase().replace(/^https?:\/\//, '').split('/')[0].split(':')[0].replace(/\.$/, '');
  if (s.length > 253 || !/^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$/.test(s)) return '';
  return s;
}

/** The platform's web address, e.g. regidesk.in, or null while none is set. */
export async function platformDomain() {
  let d = await platformSetting('domain');
  if (!d && process.env.PLATFORM_DOMAIN) {
    const env = normalizeHost(process.env.PLATFORM_DOMAIN);
    if (env) {
      const k = await db();
      await k('platform_settings').insert({ key: 'domain', value: env, updated_at: new Date(), updated_by: 'PLATFORM_DOMAIN' }).onConflict('key').ignore();
      g.__rdPlat.delete('domain');
      d = await platformSetting('domain');
    }
  }
  return d || null;
}

/** Change the platform's web address. The old one is kept so it can keep forwarding for 90 days. */
export async function setPlatformDomain(domain, by) {
  const d = normalizeHost(domain);
  if (!d) throw new Error('That is not a web address. Example: regidesk.in');
  const old = await platformDomain();
  if (old === d) return d;
  if (old) await setPlatformSetting('domain_previous', JSON.stringify({ domain: old, until: new Date(Date.now() + 90 * 86400e3).toISOString() }), by);
  await setPlatformSetting('domain', d, by);
  return d;
}

/** Slugs: 3 to 30 lower-case letters, numbers or single hyphens, not starting or ending with a hyphen. */
const RESERVED = new Set(['www', 'admin', 'platform', 'api', 'app', 'mail', 'help', 'support', 'status', 'static', 'assets', 'cdn', 'login', 'signup', 'demo', 'test']);
export function slugProblem(slug) {
  const s = String(slug || '');
  if (s.length < 3 || s.length > 30) return 'Use 3 to 30 letters or numbers.';
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(s)) return 'Use small letters, numbers and single hyphens only.';
  if (RESERVED.has(s)) return 'That address is kept for the platform. Try another.';
  return null;
}
