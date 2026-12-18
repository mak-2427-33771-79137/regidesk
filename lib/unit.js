// Which unit a visit belongs to, and the only way to read or write a unit's data.
// Every query on a unit-owned table goes through bk() or bkInsert() here, so it is always limited to
// one unit. scripts/check-unit-scope.mjs fails the build if a query skips them.
import { db } from './db.js';
import { normalizeHost, platformDomain, platformSetting } from './platform.js';

const TTL = 60e3;
const g = globalThis;
g.__rdHosts ||= new Map();

/**
 * What a host name points at:
 *   { kind: 'unit', unit }      a unit: <slug>.<platform domain>, or its own verified domain
 *   { kind: 'platform' }        the platform's own address (landing page, sign-up, platform admin)
 *   { kind: 'moved', to }       an address under the previous platform domain (forwarded for 90 days)
 *   { kind: 'none' }            nothing here
 * Sub-addresses are worked out from the slug and the current platform domain, not stored, so changing
 * the platform domain moves every unit with it.
 */
export async function resolveHost(rawHost) {
  const host = normalizeHost(rawHost);
  if (!host) return { kind: 'none' };
  const hit = g.__rdHosts.get(host);
  if (hit && Date.now() - hit.at < TTL) return hit.v;
  const v = await lookup(host);
  g.__rdHosts.set(host, { v, at: Date.now() });
  return v;
}

async function lookup(host) {
  const k = await db();
  const pd = await platformDomain();
  if (pd) {
    if (host === pd || host === 'www.' + pd) return { kind: 'platform' };
    const sub = subOf(host, pd);
    if (sub) {
      const unit = await k('units').where({ slug: sub }).first();
      return unit ? { kind: 'unit', unit } : { kind: 'none' };
    }
  }
  const prev = JSON.parse((await platformSetting('domain_previous')) || 'null');
  if (pd && prev && new Date(prev.until) > new Date()) {
    if (host === prev.domain || host === 'www.' + prev.domain) return { kind: 'moved', to: pd };
    const sub = subOf(host, prev.domain);
    if (sub) return { kind: 'moved', to: `${sub}.${pd}` };
  }
  const own = await k('unit_domains as d').join('units as u', 'u.id', 'd.unit_id')
    .where('d.host', host).whereNotNull('d.verified_at').first('u.*');
  return own ? { kind: 'unit', unit: own } : { kind: 'none' };
}

/** 21sikh.regidesk.in under regidesk.in → 21sikh (one level only) */
function subOf(host, domain) {
  if (!host.endsWith('.' + domain)) return null;
  const s = host.slice(0, -domain.length - 1);
  return s && !s.includes('.') ? s : null;
}

export function clearHostCache() { g.__rdHosts.clear(); }

/** The unit's main web address: its own verified main domain if it has one, else <slug>.<platform domain> */
export async function unitUrl(unit) {
  const k = await db();
  const own = await k('unit_domains').where({ unit_id: unit.id, is_primary: true }).whereNotNull('verified_at').first();
  if (own) return 'https://' + own.host;
  const pd = await platformDomain();
  return pd ? `https://${unit.slug}.${pd}` : null;
}

function unitId(unit) {
  const id = typeof unit === 'number' ? unit : unit?.id;
  if (!Number.isInteger(id) || id < 1) throw new Error('A unit is needed for this query.');
  return id;
}

/** A query on a unit-owned table, limited to one unit: bk(k, 'bk_rooms', unit).where(...) */
export function bk(k, table, unit) {
  const id = unitId(unit);
  const alias = String(table).split(/\s+as\s+/i).pop().trim();
  return k(table).where(`${alias}.unit_id`, id);
}

/** Insert into a unit-owned table; unit_id is always set here, never by the caller. */
export function bkInsert(k, table, unit, rows) {
  const id = unitId(unit);
  const list = (Array.isArray(rows) ? rows : [rows]).map((r) => {
    if (r.unit_id != null && r.unit_id !== id) throw new Error('A row for another unit cannot be added here.');
    return { ...r, unit_id: id };
  });
  return k(table).insert(list);
}

/**
 * The one query across units: guest WhatsApp messages that are due (index wa_due_at). Only the id and
 * unit_id come back; the worker then reads and claims each booking through bk(), inside its own unit.
 */
export function dueGuestMessages(k, now, limit = 50) {
  return k('bk_bookings').where('wa_due_at', '<=', now).orderBy('wa_due_at').limit(limit).select('id', 'unit_id');
}
