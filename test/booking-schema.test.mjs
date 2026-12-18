import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';

after(closeDb);

const TABLES = ['bk_users', 'bk_sessions', 'bk_otps', 'bk_rooms', 'bk_room_access', 'bk_bookings', 'bk_bands', 'bk_band_pays', 'bk_places', 'bk_drafts', 'bk_log', 'bk_push', 'bk_wa'];
// Keys that are meant to work across units: random tokens, and lookups made before the unit is known
const ACROSS_UNITS = new Set(['bk_sessions.token_hash', 'bk_bookings.token', 'bk_bands.pay_token', 'bk_bookings.wa_due_at', 'bk_wa.msg_id', 'bk_wa.wa_id', 'bk_wa.mobile']);

test('every booking table has unit_id, and every other key starts with it', async () => {
  const k = await freshDb();
  for (const t of TABLES) {
    const [cols] = await k.raw('show columns from ??', [t]);
    const u = cols.find((c) => c.Field === 'unit_id');
    assert.ok(u, `${t} has unit_id`);
    assert.equal(u.Null, 'NO', `${t}.unit_id is required`);
    const [idx] = await k.raw('show index from ??', [t]);
    const keys = {};
    for (const r of idx) (keys[r.Key_name] ||= [])[r.Seq_in_index - 1] = r.Column_name;
    for (const [name, colsIn] of Object.entries(keys)) {
      if (name === 'PRIMARY' && colsIn[0] === 'id') continue;
      if (colsIn[0] === 'unit_id' || ACROSS_UNITS.has(`${t}.${colsIn[0]}`)) continue;
      if (name.endsWith('_unit_id_foreign')) continue;
      assert.fail(`${t}: key ${name} (${colsIn.join(', ')}) should start with unit_id`);
    }
  }
});

test('two units can use the same room name and the same mobile; one unit cannot twice', async () => {
  const k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para' });
  await bkInsert(k, 'bk_rooms', a, { name: 'Suite 1' });
  await bkInsert(k, 'bk_rooms', b, { name: 'Suite 1' });
  await assert.rejects(bkInsert(k, 'bk_rooms', a, { name: 'Suite 1' }));
  await bkInsert(k, 'bk_users', a, { name: 'Capt A. Sharma', mobile: '9812345678' });
  await bkInsert(k, 'bk_users', b, { name: 'Capt A. Sharma', mobile: '9812345678' });
  await assert.rejects(bkInsert(k, 'bk_users', a, { name: 'Someone else', mobile: '9812345678' }));
  await bkInsert(k, 'bk_places', a, { name: 'Main mess', created_at: new Date(), updated_at: new Date() });
  await bkInsert(k, 'bk_places', b, { name: 'Main mess', created_at: new Date(), updated_at: new Date() });
});

test("one unit's bookings never show in another's calendar", async () => {
  const k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para' });
  const [ra] = await bkInsert(k, 'bk_rooms', a, { name: 'Suite 1' });
  const [rb] = await bkInsert(k, 'bk_rooms', b, { name: 'Suite 1' });
  const when = { start_at: new Date('2026-12-19T06:30:00Z'), end_at: new Date('2026-12-21T04:30:00Z'), created_at: new Date() };
  await bkInsert(k, 'bk_bookings', a, { room_id: ra, guest_name: 'Maj P. Nair', ...when });
  await bkInsert(k, 'bk_bookings', b, { room_id: rb, guest_name: 'Capt V. Singh', ...when });
  const cal = await bk(k, 'bk_bookings as b', a).join('bk_rooms as r', 'r.id', 'b.room_id').where('b.start_at', '<', new Date('2027-01-01')).select('b.guest_name', 'r.name');
  assert.deepEqual(cal.map((x) => x.guest_name), ['Maj P. Nair']);
});

test('a row cannot point at a unit that does not exist', async () => {
  const k = await freshDb();
  await assert.rejects(bkInsert(k, 'bk_rooms', 999, { name: 'Suite 1' }));
});

test('the calendar query uses the unit index, not a full scan', async () => {
  const k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh' });
  const q = bk(k, 'bk_bookings', a).where('room_id', 1).where('start_at', '<', new Date()).where('end_at', '>', new Date()).toSQL().toNative();
  const [plan] = await k.raw('explain ' + q.sql, q.bindings);
  assert.notEqual(plan[0].type, 'ALL', 'not a full table scan');
  assert.ok(String(plan[0].possible_keys).includes('unit_id'), 'a unit_id index can be used');
});
