import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk } from '../lib/unit.js';
import { importForefirst } from '../lib/importff.js';
import { bandFees } from '../lib/bandpay.js';
import { bandAccount } from '../lib/bandlink.js';

after(closeDb);
let k;
const t0 = new Date('2026-11-01T06:30:00Z');
// a small Forefirst: ids that do not start at 1, a column regidesk does not have, files on Forefirst's disk
const SRC = {
  bk_users: [
    { id: 41, rank: 'Col', name: 'CO', mobile: '9811111111', role: 'approver', approver_kind: 'co', status: 'active', created_at: t0, payok_old_flag: 1 },
    { id: 42, rank: 'Maj', name: 'Super', mobile: '9877777777', role: 'approver', approver_kind: 'super', status: 'active', created_at: t0 },
    { id: 43, rank: 'Capt', name: 'Officer', mobile: '9812345678', role: 'officer', status: 'active', created_at: t0 },
  ],
  bk_rooms: [{ id: 7, name: 'Suite 1', grp: 'Suites', active: 1, sort: 1, default_in: '12:00', default_out: '10:00' }],
  bk_places: [{ id: 3, name: 'Stadium', uses: 2, created_at: t0, updated_at: t0 }],
  bk_room_access: [{ id: 1, user_id: 43, perms: '[]', given_at: t0 }, { id: 2, user_id: 999, perms: '[]', given_at: t0 }],
  bk_bookings: [
    { id: 900, room_id: 7, kind: 'guest', status: 'confirmed', guest_name: 'Mr Rao', start_at: t0, end_at: new Date(+t0 + 2 * 86400e3), requested_by: 43, decided_by: 41, token: 'tokFF900abc', created_at: t0 },
    { id: 901, room_id: 7, kind: 'guest', status: 'requested', guest_name: 'Mr Das', start_at: t0, end_at: new Date(+t0 + 86400e3), requested_by: 43, created_at: t0 },
  ],
  bk_bands: [{ id: 50, band: 'jazz', status: 'confirmed', occasion: 'Dinner', start_at: t0, end_at: new Date(+t0 + 3 * 3600e3), requested_by: 43, decided_by: 41, created_at: t0, pay_file: 'abcdefghijklmnopqrstuvwx.png', pay_status: 'received', pay_credit_amount: 5000, category: 'serving' }],
  bk_band_pays: [{ id: 5, band_id: 50, kind: 'advance', mode: 'upi', amount: 5000, status: 'received', applied: 'advance', by_name: 'Clerk', created_at: t0, files: '[{"f":"x.png"}]' }],
  bk_log: [{ id: 1, who: 'CO', action: 'room.approve', details: 'Mr Rao', booking_id: 900, undo: '{"id":900}', at: t0 }, { id: 2, who: 'CO', action: 'x', details: 'old', booking_id: 12345, at: t0 }],
};
const SETTINGS = { bk_band_fee: JSON.stringify({ jazzServing: 22000, hours: 3, extra: 4000, lockDays: 3 }), bk_band_pay: JSON.stringify({ jazz: 6000, pipe: 5000, accName: 'Fund', accNo: '1234567890', ifsc: 'SBIN0001234', bank: 'SBI', delay: 1 }) };
const src = { rows: async (t) => SRC[t] || [], setting: async (key) => SETTINGS[key] ?? null };

beforeEach(async () => { k = await freshDb(); });

test('dry run changes nothing; the import makes a setting-up unit with every link mapped', async () => {
  const dry = await importForefirst({ src, dst: k, domain: 'forefirst.org' });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.counts.bk_bookings, 2);
  assert.equal(dry.skipped.bk_room_access, 1, 'access for a person who is not there is left out');
  assert.equal((await k('units').count('id as n').first()).n, 0, 'the dry run wrote nothing');

  const r = await importForefirst({ src, dst: k, domain: 'forefirst.org', dryRun: false });
  const unit = await k('units').where({ id: r.unitId }).first();
  assert.deepEqual([unit.slug, unit.status], ['forefirst', 'setup']);
  const users = await bk(k, 'bk_users', unit).orderBy('id');
  assert.equal(users.length, 3);
  const id = Object.fromEntries(users.map((u) => [u.mobile, u.id]));
  const room = await bk(k, 'bk_rooms', unit).first();
  const b900 = await bk(k, 'bk_bookings', unit).where({ token: 'tokFF900abc' }).first();
  assert.deepEqual([b900.room_id, b900.requested_by, b900.decided_by], [room.id, id['9812345678'], id['9811111111']]);
  const band = await bk(k, 'bk_bands', unit).first();
  assert.equal(band.pay_file, null);
  assert.equal(!!band.pay_file_gone, true);
  assert.equal(band.requested_by, id['9812345678']);
  const pay = await bk(k, 'bk_band_pays', unit).first();
  assert.deepEqual([pay.band_id, pay.files], [band.id, null]);
  const logs = await bk(k, 'bk_log', unit).orderBy('id');
  assert.deepEqual(logs.map((l) => [l.booking_id, l.undo]), [[b900.id, null], [null, null]]);
  assert.equal((await bk(k, 'bk_room_access', unit)).length, 1);
  const fees = await bandFees(unit);
  assert.deepEqual([fees.jazzServing, fees.hours, fees.extra, fees.jazzAdvance, fees.jazzRetired], [22000, 3, 4000, 6000, 30000]);
  assert.equal((await bandAccount(unit)).accNo, '1234567890');
  const dom = await k('unit_domains').where({ unit_id: unit.id }).first();
  assert.deepEqual([dom.host, dom.verified_at], ['forefirst.org', null]);
  // twice: refused, nothing doubled
  await assert.rejects(importForefirst({ src, dst: k, dryRun: false }), /already exists/);
});

test('a failure part-way leaves nothing behind', async () => {
  const bad = { ...src, rows: async (t) => (t === 'bk_bands' ? [{ id: 1, band: 'jazz', status: 'confirmed', occasion: null, start_at: t0, end_at: t0, created_at: t0 }] : SRC[t] || []) };
  await assert.rejects(importForefirst({ src: bad, dst: k, dryRun: false }));
  assert.equal((await k('units').count('id as n').first()).n, 0);
  assert.equal((await k('bk_users').count('id as n').first()).n, 0);
});
