import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { istDay, addDays, fromIst, bookingData } from '../lib/booking.js';
import { requestBand, enterHours, bandData, perfDays } from '../lib/bands.js';
import { savePerson } from '../lib/people.js';

after(closeDb);
let k, A, co, adj, officer, jazz, pipe, nco;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const day = (n) => addDays(istDay(), n);
const band = async (b, d0, d1, from, to, extra = {}) => {
  const [id] = await bkInsert(k, 'bk_bands', A, { band: b, status: 'confirmed', occasion: `${b} ${d0}`, start_at: fromIst(d0, from || '00:00'), end_at: fromIst(d1, to || '23:59'), time_tbc: !from, created_at: new Date(), ...extra });
  return id;
};

beforeEach(async () => {
  k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  A = await k('units').where({ id: a }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  adj = await user(A, { rank: 'Maj', name: 'Adjt', mobile: '9811111112', role: 'approver', approver_kind: 'other' });
  officer = await user(A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  jazz = await user(A, { rank: 'Hav', name: 'Jazz', mobile: '9811111121', role: 'jazz' });
  pipe = await user(A, { rank: 'Hav', name: 'Pipe', mobile: '9811111122', role: 'pipe' });
  nco = await user(A, { rank: 'Nb Sub', name: 'NCO', mobile: '9811111123', role: 'bandnco' });
});

test('days played: several days, after midnight, time TBC', () => {
  assert.deepEqual(perfDays(fromIst('2026-12-20', '20:00'), fromIst('2026-12-21', '01:00'), false).map((d) => d.day), ['2026-12-20']);
  const three = perfDays(fromIst('2026-12-20', '18:00'), fromIst('2026-12-22', '21:00'), false);
  assert.deepEqual(three.map((d) => d.day), ['2026-12-20', '2026-12-21', '2026-12-22']);
  assert.equal(three[0].opens.toISOString(), fromIst('2026-12-20', '21:00').toISOString());
  assert.equal(perfDays(fromIst('2026-12-20', '00:00'), fromIst('2026-12-20', '23:59'), true)[0].opens.toISOString(), fromIst('2026-12-20', '22:00').toISOString());
});

test('band staff: the role can be given, they see only their band, cannot book, and enter hours after playing', async () => {
  const p = await savePerson(A, co, { rank: 'Hav', name: 'New', mobile: '9811111130', role: 'pipe' });
  assert.ok(p);
  const j = await band('jazz', day(-1), day(-1), '19:00', '22:00');
  await band('pipe', day(-1), day(-1), '19:00', '20:00');
  await band('jazz', day(2), day(2), '19:00', '22:00');
  await assert.rejects(requestBand(A, jazz, { band: 'jazz', occasion: 'X', day: day(3), tbc: true }), /cannot book/);
  const dj = await bandData(A, jazz);
  assert.ok(dj.list.every((x) => x.band === 'jazz'), 'Jazz Band staff see the Jazz Band only');
  assert.ok(dj.list.every((x) => !x.contactMobile));
  assert.equal(dj.hours.length, 1);
  assert.equal(dj.hours[0].perf.canEnter, true);
  assert.equal((await bandData(A, nco)).hours.length, 2, 'the Band NCO sees both bands');
  assert.equal((await bandData(A, officer)).hours.length, 0);
  // wrong band, officers and the Adjt cannot enter; 1 to 12 hours
  await assert.rejects(enterHours(A, pipe, { id: j, hours: [3] }), /Only the band staff/);
  await assert.rejects(enterHours(A, adj, { id: j, hours: [3] }), /Only the band staff/);
  await assert.rejects(enterHours(A, jazz, { id: j, hours: [13] }), /between 1 and 12/);
  await assert.rejects(enterHours(A, jazz, { id: j, hours: [3, 2] }), /each day/);
  await enterHours(A, jazz, { id: j, hours: [3] });
  const row = await bk(k, 'bk_bands', A).where({ id: j }).first();
  assert.equal(row.perf_hours, '[3]');
  assert.equal(row.perf_by, 'Hav Jazz');
  assert.equal((await enterHours(A, jazz, { id: j, hours: [3] })).same, true);
  // not before the band has played
  const later = await band('jazz', day(0), day(0), '23:00', '23:30');
  await assert.rejects(enterHours(A, jazz, { id: later, hours: [2] }, fromIst(day(0), '22:00')), /Only the band staff/);
  // band staff get the Bands tab and no room tabs
  const d = await bookingData(A, jazz);
  assert.equal(d.can.bands, true);
  assert.equal(d.can.rooms, false);
  assert.equal(d.can.staff, true);
});

test('locked 3 days after the last day; then only the CO or Super Admin', async () => {
  const id = await band('jazz', day(-5), day(-5), '19:00', '21:00');
  await assert.rejects(enterHours(A, jazz, { id, hours: [2] }), /locked/);
  await enterHours(A, co, { id, hours: [4] });
  assert.equal((await bk(k, 'bk_bands', A).where({ id }).first()).perf_hours, '[4]');
  const x = (await bandData(A, jazz)).hours.find((r) => r.id === id);
  assert.equal(x.perf.locked, true);
  assert.equal(x.perf.canEnter, false);
});
