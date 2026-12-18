import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { bookingData, istDay, addDays } from '../lib/booking.js';
import { unitModules, needModule, setUnitModule } from '../lib/modules.js';
import { modulesOf, allowModule } from '../lib/admin.js';
import { requestBand } from '../lib/bands.js';

after(closeDb);
let k, A, B, co, adj, coB;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };

beforeEach(async () => {
  k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first(); B = await k('units').where({ id: b }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  adj = await user(A, { rank: 'Maj', name: 'Adjt', mobile: '9811111112', role: 'approver', approver_kind: 'other' });
  coB = await user(B, { rank: 'Col', name: 'B. CO', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
});

test('all three modules are allowed and on by default', async () => {
  const m = await unitModules(A);
  assert.deepEqual(Object.keys(m), ['rooms', 'jazz', 'pipe']);
  assert.ok(Object.values(m).every((x) => x.allowed && x.on));
});

test('the platform stops a module: greyed out (allowed false) in that unit only, refused, and the unit cannot turn it on', async () => {
  await allowModule(A.id, 'jazz', false);
  const m = await modulesOf(A.id);
  assert.equal(m.jazz.allowed, false);
  assert.equal(m.jazz.on, false);
  assert.equal((await unitModules(B)).jazz.on, true, 'another unit keeps it');
  await assert.rejects(needModule(A, 'jazz'), /not available for your unit/);
  await assert.rejects(setUnitModule(A, co, { key: 'jazz', on: true }), /not available/);
  await assert.rejects(requestBand(A, co, { band: 'jazz', occasion: 'Dinner', day: addDays(istDay(), 2), tbc: true }), /not available/);
  // allowed again: back on, as the unit had it
  await allowModule(A.id, 'jazz', true);
  assert.equal((await unitModules(A)).jazz.on, true);
});

test('the unit turns an allowed module off and on (CO, 2IC, Super Admin only); guest rooms off empties the room screen', async () => {
  await assert.rejects(setUnitModule(A, adj, { key: 'rooms', on: false }), /Only the CO/);
  await setUnitModule(A, co, { key: 'rooms', on: false });
  await assert.rejects(needModule(A, 'rooms'), /turned off for your unit/);
  const d = await bookingData(A, co);
  assert.equal(d.modules.rooms.allowed, true);
  assert.equal(d.modules.rooms.on, false);
  assert.deepEqual(d.rooms, []);
  assert.equal(d.can.book, false);
  assert.equal(d.can.bands, true);
  await setUnitModule(A, co, { key: 'rooms', on: true });
  assert.equal((await bookingData(A, co)).can.book, true);
  // a unit's own switch never reaches another unit
  await setUnitModule(B, coB, { key: 'pipe', on: false });
  assert.equal((await unitModules(A)).pipe.on, true);
});
