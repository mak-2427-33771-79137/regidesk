import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { istDay, addDays } from '../lib/booking.js';
import { requestBand, decideBand, cancelBand, updateBand, bandData, saveUnitBands } from '../lib/bands.js';

after(closeDb);
let k, A, B, officer, co, adj, mess, coB;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const day = (n) => addDays(istDay(), n);
const ask = (who, extra = {}) => requestBand(A, who, { band: 'jazz', occasion: 'Regimental dinner', day: day(3), from: '19:00', to: '22:00', ...extra });

beforeEach(async () => {
  k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first(); B = await k('units').where({ id: b }).first();
  officer = await user(A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  adj = await user(A, { rank: 'Maj', name: 'Adjt', mobile: '9811111112', role: 'approver', approver_kind: 'other' });
  mess = await user(A, { name: 'Mess Hav', mobile: '9811111113', role: 'mess' });
  coB = await user(B, { rank: 'Col', name: 'B. CO', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
});

test('an officer asks, an approver approves; a second booking at the same time is stopped unless forced', async () => {
  await assert.rejects(ask(mess), /cannot book a band/);
  await assert.rejects(ask(officer, { occasion: '' }), /occasion/);
  await assert.rejects(ask(officer, { from: '19:00', to: '' }), /both playing times/);
  const { id, status } = await ask(officer, { contactMobile: '+91 98765 43210' });
  assert.equal(status, 'requested');
  await assert.rejects(decideBand(A, officer, { id, decision: 'approve' }), /Only approvers/);
  await assert.rejects(decideBand(B, coB, { id, decision: 'approve' }), /not found/, 'another unit cannot decide it');
  await decideBand(A, adj, { id, decision: 'approve' });
  await assert.rejects(decideBand(A, co, { id, decision: 'approve' }), /already confirmed/);
  const row = await bk(k, 'bk_bands', A).where({ id }).first();
  assert.equal(row.contact_mobile, '9876543210');
  // the CO books straight away; an overlap is stopped, a later slot the same day is a warning only
  await assert.rejects(requestBand(A, co, { band: 'jazz', occasion: 'Ladies night', day: day(3), from: '21:00', to: '23:00' }), /already booked then: Regimental dinner/);
  const late = await requestBand(A, co, { band: 'jazz', occasion: 'Ladies night', day: day(3), from: '22:00', to: '23:30' });
  assert.equal(late.status, 'confirmed');
  assert.match(late.warn, /also has Regimental dinner/);
  const forced = await requestBand(A, co, { band: 'jazz', occasion: 'Guest night', day: day(3), from: '20:00', to: '21:00', force: true });
  assert.equal(forced.status, 'confirmed');
  // the Pipe Band is not affected; the same booking in another unit is not either
  assert.equal((await requestBand(A, co, { band: 'pipe', occasion: 'Beating retreat', day: day(3), from: '19:00', to: '20:00' })).warn, null);
  assert.equal((await requestBand(B, coB, { band: 'jazz', occasion: 'Dinner', day: day(3), from: '19:00', to: '22:00' })).warn, null);
});

test('time not known yet, several days, after midnight; change, decline and cancel', async () => {
  const tbc = await requestBand(A, co, { band: 'pipe', occasion: 'Raising Day', day: day(5), endDay: day(7), tbc: true });
  const d = await bandData(A, co);
  const x = d.list.find((r) => r.id === tbc.id);
  assert.equal(x.play, 'time TBC');
  assert.equal(x.endDay, day(7));
  assert.deepEqual(x.missing, ['playing time', 'venue', 'contact mobile']);
  await assert.rejects(requestBand(A, co, { band: 'pipe', occasion: 'Long', day: day(1), endDay: day(17), tbc: true }), /15 days/);
  const night = await requestBand(A, co, { band: 'jazz', occasion: 'New Year', day: day(2), from: '22:00', to: '01:00' });
  const n = (await bandData(A, co)).list.find((r) => r.id === night.id);
  assert.equal(n.play, '2200–0100h');
  // change: only approvers
  await assert.rejects(updateBand(A, officer, { id: tbc.id, occasion: 'Raising Day', day: day(5), from: '10:00', to: '12:00' }), /Only approvers/);
  await updateBand(A, adj, { id: tbc.id, band: 'pipe', occasion: 'Raising Day', day: day(5), from: '10:00', to: '12:00', venue: 'Parade ground' });
  const changed = (await bandData(A, co)).list.find((r) => r.id === tbc.id);
  assert.equal(changed.play, '1000–1200h');
  assert.equal(changed.venue, 'Parade ground');
  // decline needs a reason; the officer withdraws their own request; a confirmed one needs a reason
  const req = await ask(officer);
  await assert.rejects(decideBand(A, adj, { id: req.id, decision: 'reject' }), /reason/);
  const req2 = await ask(officer, { occasion: 'Farewell', day: day(9) });
  await cancelBand(A, officer, { id: req2.id });
  await assert.rejects(cancelBand(A, officer, { id: night.id }), /Only approvers/);
  await assert.rejects(cancelBand(A, co, { id: night.id }), /reason/);
  await cancelBand(A, co, { id: night.id, reason: 'Called off' });
  const mine = await bandData(A, officer);
  assert.deepEqual(mine.mine.map((r) => r.status).sort(), ['cancelled', 'requested']);
  assert.equal(mine.waiting.length, 0, 'officers do not see requests waiting');
  assert.equal(mine.list.some((r) => r.contactMobile), false, 'officers do not see contact mobiles');
  assert.equal((await bandData(A, adj)).waiting.length, 1);
});

test('which bands the unit has; the band list reads with 3 indexed queries', async () => {
  await assert.rejects(saveUnitBands(A, adj, { bands: ['jazz'] }), /Only the CO/);
  await saveUnitBands(A, co, { bands: ['jazz', 'drums'] });
  assert.deepEqual((await bandData(A, co)).bands, [{ key: 'jazz', name: 'Jazz Band' }]);
  await assert.rejects(requestBand(A, co, { band: 'pipe', occasion: 'X', day: day(2), tbc: true }), /Choose the band/);
  const seen = [];
  const on = (q) => seen.push(q.sql);
  k.on('query', on);
  await bandData(A, adj);
  k.removeListener('query', on);
  const band = seen.filter((s) => /bk_bands/.test(s));
  assert.ok(band.length <= 3, band.join(' | '));
  assert.ok(band.every((s) => /`unit_id` = \?/.test(s)));
  const [plan] = await k.raw('explain select * from bk_bands where unit_id = ? and requested_by = ? and start_at > ?', [A.id, officer.id, new Date()]);
  assert.notEqual(plan[0].type, 'ALL');
});
