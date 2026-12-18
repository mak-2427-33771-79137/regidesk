// One-time import of Forefirst Booking (kainlee, forefirst.org) into regidesk as a new unit. Run by the
// platform team with scripts/import-forefirst.mjs; kainlee and forefirst.org are only read, never changed.
//   - Everything goes in one transaction: it all lands, or nothing does. A dry run does the same and rolls back.
//   - Every id is new; links between tables (room, person, booking, band) are mapped to the new ids.
//   - The new unit starts as "setting up", so no WhatsApp goes to anyone until a platform admin makes it live.
//   - Not brought over: sign-in codes and sessions (people sign in again), push subscriptions, drafts, the
//     WhatsApp log, and uploaded files (they stay on forefirst.org's disk; the booking shows there was one).
//   - Settings: the band fees and the payment account become the unit's own settings.
import { bkInsert } from './unit.js';
import { normalizeHost } from './platform.js';

// table → { the id map it fills, its links: column → id map they use }
const PLAN = [
  ['bk_users', 'users', {}],
  ['bk_rooms', 'rooms', {}],
  ['bk_places', null, {}],
  ['bk_room_access', null, { user_id: 'users' }],
  ['bk_bookings', 'bookings', { room_id: 'rooms', requested_by: 'users', decided_by: 'users' }],
  ['bk_bands', 'bands', { requested_by: 'users', decided_by: 'users' }],
  ['bk_band_pays', null, { band_id: 'bands' }],
  ['bk_log', null, { booking_id: 'bookings' }],
];
// columns whose files stay behind: cleared, and the "had one" flag set
const FILES = { bk_bands: [['pay_file', 'pay_file_gone'], ['bal_file', 'bal_file_gone']], bk_band_pays: [['files', null]] };
const SLUG = /^[a-z0-9]([a-z0-9-]{1,28}[a-z0-9])$/;

/**
 * src: { rows(table) → array of rows (empty if the table is not there), setting(key) → string | null }
 * dst: the regidesk knex. Returns { unitId, counts, skipped, dryRun }.
 */
export async function importForefirst({ src, dst, slug = 'forefirst', name = 'Forefirst', domain = '', dryRun = true, log = () => {} }) {
  if (!SLUG.test(slug)) throw new Error(`The slug "${slug}" is not valid (3–30 letters, digits or dashes).`);
  const host = domain ? normalizeHost(domain) : '';
  if (domain && !host) throw new Error(`"${domain}" is not a web address.`);
  if (await dst('units').where({ slug }).first()) throw new Error(`A unit with the slug "${slug}" already exists. Nothing was imported.`);
  if (host && (await dst('unit_domains').where({ host }).first())) throw new Error(`${host} is already used by a unit. Nothing was imported.`);

  const users = await src.rows('bk_users');
  if (!users.length) throw new Error('No people found in the source (bk_users is empty). Is it the right database?');
  if (!users.some((u) => u.role === 'approver' && u.approver_kind === 'super' && u.status === 'active')) log('Note: the source has no active Super Admin. Add one in regidesk before the unit goes live.');

  const counts = {};
  const skipped = {};
  const ROLLBACK = new Error('dry run');
  let unitId = null;
  try {
    await dst.transaction(async (trx) => {
      [unitId] = await trx('units').insert({ slug, name, status: 'setup', created_at: new Date() });
      const unit = { id: unitId };
      const maps = { users: new Map(), rooms: new Map(), bookings: new Map(), bands: new Map() };
      for (const [table, fills, links] of PLAN) {
        const rows = table === 'bk_users' ? users : await src.rows(table);
        const cols = new Set(Object.keys(await trx(table).columnInfo()));
        cols.delete('id'); cols.delete('unit_id');
        const out = [];
        let dropped = 0;
        for (const r of rows) {
          const row = {};
          for (const [c, v] of Object.entries(r)) if (cols.has(c)) row[c] = v;
          let ok = true;
          for (const [c, m] of Object.entries(links)) {
            if (row[c] == null) continue;
            const to = maps[m].get(r[c]);
            // a link to a row that is not there: a log line keeps its text, anything else is left out
            if (to == null) { if (table === 'bk_log') row[c] = null; else ok = false; } else row[c] = to;
          }
          if (!ok) { dropped += 1; continue; }
          for (const [f, flag] of FILES[table] || []) {
            if (row[f]) { if (flag && cols.has(flag)) row[flag] = true; row[f] = null; }
          }
          if (table === 'bk_log') row.undo = null; // an undo names old ids: not usable here
          out.push({ old: r.id, row });
        }
        if (fills) {
          for (const x of out) { const [id] = await bkInsert(trx, table, unit, x.row); maps[fills].set(x.old, id); }
        } else {
          for (let i = 0; i < out.length; i += 500) await bkInsert(trx, table, unit, out.slice(i, i + 500).map((x) => x.row));
        }
        counts[table] = out.length;
        if (dropped) skipped[table] = dropped;
        log(`${table}: ${out.length}${dropped ? ` (${dropped} left out: linked to a row that is not there)` : ''}`);
      }

      // settings → the unit's own
      const J = async (key) => { try { return JSON.parse((await src.setting(key)) || 'null') || null; } catch { return null; } };
      const fee = await J('bk_band_fee');
      const pay = await J('bk_band_pay');
      const set = (key, value) => bkInsert(trx, 'unit_settings', unit, { key, value: JSON.stringify(value), updated_at: new Date() });
      if (fee || pay) {
        const f = { ...(fee || {}) };
        const v = {};
        for (const key of ['jazzServing', 'jazzRetired', 'pipeServing', 'pipeRetired', 'hours', 'extra']) if (Number.isFinite(Number(f[key]))) v[key] = Number(f[key]);
        if (pay && Number.isFinite(Number(pay.jazz))) v.jazzAdvance = Number(pay.jazz);
        if (pay && Number.isFinite(Number(pay.pipe))) v.pipeAdvance = Number(pay.pipe);
        await set('band_fee', v);
        counts.band_fee = 1;
      }
      if (pay && (pay.accNo || pay.accName)) {
        await set('band_account', { accName: pay.accName || '', accNo: pay.accNo || '', ifsc: pay.ifsc || '', bank: pay.bank || '', upi: pay.upi || '' });
        counts.band_account = 1;
      }
      if (host) {
        await trx('unit_domains').insert({ unit_id: unitId, host, kind: 'custom', is_primary: false, verify_token: (await import('node:crypto')).randomBytes(12).toString('hex'), created_at: new Date() });
        counts.unit_domains = 1;
      }
      if (dryRun) throw ROLLBACK;
    });
  } catch (e) {
    if (e !== ROLLBACK) throw e;
  }
  return { unitId: dryRun ? null : unitId, counts, skipped, dryRun };
}
