import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { saveRoom, requestRoom, decide, cancel, bookingData, whereCanStay, fromIst, istDay, addDays, move, update, history, undo } from '../lib/booking.js';

after(closeDb);
let k, A, B, officer, co, adj, mess, otherCo;
const unit = async (id) => k('units').where({ id }).first();
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const day = (n) => addDays(istDay(), n);
const ask = (who, n, m, extra = {}) => requestRoom(A, who, { inDay: day(n), outDay: day(m), name: 'Lt Col Rao', ...extra });

beforeEach(async () => {
  k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await unit(a); B = await unit(b);
  officer = await user(A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  adj = await user(A, { rank: 'Maj', name: 'Adjt', mobile: '9811111112', role: 'approver', approver_kind: 'other' });
  mess = await user(A, { name: 'Mess Hav', mobile: '9811111113', role: 'mess' });
  otherCo = await user(B, { rank: 'Col', name: 'B. CO', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
});

test('only the CO, 2IC and Super Admin change the room list, and names are unique per unit', async () => {
  await assert.rejects(saveRoom(A, officer, { name: 'Room 1' }), /Only the CO/);
  const { id } = await saveRoom(A, co, { name: 'Room 1' });
  await saveRoom(B, otherCo, { name: 'Room 1' }); // same name in another unit is fine
  await assert.rejects(saveRoom(A, co, { name: 'Room 1' }), /already a room/);
  await saveRoom(A, co, { id, name: 'Room 1', reserve: true, defaultIn: '14:00' });
  const r = await bk(k, 'bk_rooms', A).where({ id }).first();
  assert.equal(r.default_in, '14:00');
  assert.equal(!!r.reserve, true);
  await assert.rejects(saveRoom(B, otherCo, { id, name: 'Taken over' }), /not found/, 'a room of another unit cannot be changed');
});

test('an officer asks, an approver approves, and the room is then taken for those dates', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  const { id, status } = await ask(officer, 1, 3, { mobile: '+91 98765 43210' });
  assert.equal(status, 'requested');
  await assert.rejects(decide(A, officer, { id, decision: 'approve', roomId: r1 }), /Only approvers/);
  await decide(A, adj, { id, decision: 'approve', roomId: r1 });
  await assert.rejects(decide(A, co, { id, decision: 'approve', roomId: r1 }), /already confirmed/);
  const row = await bk(k, 'bk_bookings', A).where({ id }).first();
  assert.equal(row.status, 'confirmed');
  assert.equal(row.guest_mobile, '9876543210');
  const fits = await whereCanStay(A, fromIst(day(2)), fromIst(day(4)));
  assert.equal(fits.find((f) => f.roomId === r1).state, 'clash');
  const next = await ask(officer, 2, 4);
  await assert.rejects(decide(A, adj, { id: next.id, decision: 'approve', roomId: r1 }), /not free/);
  await assert.rejects(decide(A, adj, { id: next.id, decision: 'reject' }), /reason/);
  await decide(A, adj, { id: next.id, decision: 'reject', reason: 'Full that week' });
  assert.equal((await bk(k, 'bk_bookings', A).where({ id: next.id }).first()).status, 'rejected');
});

test('the CO books straight away but never over another guest; reserve rooms are for the CO', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Reserve', reserve: true });
  const b = await ask(co, 1, 2, { roomId: r1 });
  assert.equal(b.status, 'confirmed');
  await assert.rejects(ask(co, 1, 3, { roomId: r1 }), /not free/);
  const req = await ask(officer, 5, 6, { roomId: r1 });
  await assert.rejects(decide(A, adj, { id: req.id, decision: 'approve' }), /reserve room/);
  await decide(A, co, { id: req.id, decision: 'approve' });
});

test('cancelling: the officer withdraws their own request; a confirmed booking needs an approver or mess staff and a reason', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  const mine = await ask(officer, 1, 2);
  await cancel(A, officer, { id: mine.id });
  const conf = await ask(co, 3, 4, { roomId: r1 });
  await assert.rejects(cancel(A, officer, { id: conf.id, reason: 'x' }), /Only approvers/);
  await assert.rejects(cancel(A, mess, { id: conf.id }), /reason/);
  await cancel(A, mess, { id: conf.id, reason: 'Guest not coming' });
  await assert.rejects(cancel(A, co, { id: conf.id, reason: 'again' }), /already cancelled/);
  const logs = await bk(k, 'bk_log', A).where({ action: 'room.cancel' });
  assert.equal(logs.length, 2);
});

test('one unit never sees or touches another unit’s bookings', async () => {
  await saveRoom(A, co, { name: 'Room 1' });
  const a = await ask(officer, 1, 2);
  await assert.rejects(decide(B, otherCo, { id: a.id, decision: 'reject', reason: 'x' }), /not found/);
  await assert.rejects(cancel(B, otherCo, { id: a.id, reason: 'x' }), /not found/);
  const dB = await bookingData(B, otherCo);
  assert.equal(dB.rooms.length, 0);
  assert.equal(dB.bookings.length, 0);
  assert.equal(dB.pending.length, 0);
  const dA = await bookingData(A, adj);
  assert.equal(dA.pending.length, 1);
  assert.equal(dA.bookings.length, 1);
});

test('guest mobiles go only to approvers and mess staff', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  await ask(co, 1, 2, { roomId: r1, mobile: '9876543210' });
  assert.equal((await bookingData(A, officer)).bookings[0].mobile, '');
  assert.equal((await bookingData(A, mess)).bookings[0].mobile, '9876543210');
  assert.equal((await bookingData(A, officer)).can.approve, false);
  assert.equal((await bookingData(A, co)).can.command, true);
});

test('the booking screen reads with a handful of indexed queries', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  for (let i = 0; i < 5; i++) await ask(co, i * 2, i * 2 + 1, { roomId: r1 });
  const seen = [];
  const on = (q) => seen.push(q.sql);
  k.on('query', on);
  await bookingData(A, co);
  k.removeListener('query', on);
  assert.ok(seen.length <= 5, `${seen.length} queries: ${seen.join(' | ')}`);
  assert.ok(seen.every((s) => /`unit_id` = \?/.test(s) || /unit_settings/.test(s)), 'every query is limited to the unit');
  const [plan] = await k.raw('explain select * from bk_bookings where unit_id = ? and status in (?, ?) and start_at < ? and end_at > ?', [A.id, 'confirmed', 'requested', new Date(), new Date()]);
  assert.notEqual(plan[0].type, 'ALL', 'the calendar query uses an index');
});

test('approvers move a guest; a whole-night clash is refused, a change-over time clash only when asked', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  const { id: r2 } = await saveRoom(A, co, { name: 'Room 2' });
  const g = await ask(co, 1, 3, { roomId: r1, inHm: '12:00', outHm: '10:00' });
  await assert.rejects(move(A, officer, { id: g.id, roomId: r2 }), /Only approvers/);
  // Room 2: a guest leaving at 1400h on the arrival day (time clash) …
  const early = await ask(co, 0, 1, { roomId: r2, outHm: '14:00' });
  await assert.rejects(move(A, adj, { id: g.id, roomId: r2 }), /time clash/);
  const r = await move(A, adj, { id: g.id, roomId: r2, overTime: true });
  assert.equal(r.overlap, true);
  let row = await bk(k, 'bk_bookings', A).where({ id: g.id }).first();
  assert.equal(row.room_id, r2);
  assert.match(row.overlap_note, /time clash/);
  // … but a whole-night clash never goes ahead
  await cancel(A, co, { id: early.id, reason: 'x' });
  await ask(co, 1, 3, { roomId: r1 });
  await assert.rejects(move(A, adj, { id: g.id, roomId: r1, overTime: true }), /not free/);
  // undo puts it back where it was (here: blocked, since Room 1 is now taken)
  const { rows } = await history(A, adj);
  const mv = rows.find((x) => x.action === 'room.move');
  assert.equal(mv.undo, true);
  await assert.rejects(undo(A, adj, { logId: mv.id }), /not free/);
  row = await bk(k, 'bk_bookings', A).where({ id: g.id }).first();
  assert.equal(row.room_id, r2);
});

test('undo brings back a cancelled booking once, if its room is still free', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  const g = await ask(co, 1, 3, { roomId: r1 });
  await cancel(A, co, { id: g.id, reason: 'Guest not coming' });
  const log = (await history(A, co)).rows.find((x) => x.action === 'room.cancel');
  await undo(A, co, { logId: log.id });
  assert.equal((await bk(k, 'bk_bookings', A).where({ id: g.id }).first()).status, 'confirmed');
  await assert.rejects(undo(A, co, { logId: log.id }), /Nothing to undo/);
  await assert.rejects(undo(B, otherCo, { logId: log.id }), /Nothing to undo/, 'another unit cannot undo it');
});

test('changing dates keeps the room free of clashes and says what changed', async () => {
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  const g = await ask(co, 1, 3, { roomId: r1 });
  await ask(co, 5, 7, { roomId: r1 });
  await assert.rejects(update(A, adj, { id: g.id, inDay: day(1), outDay: day(6), name: 'Lt Col Rao' }), /not free then/);
  await assert.rejects(update(A, officer, { id: g.id, inDay: day(1), outDay: day(4), name: 'Lt Col Rao' }), /Only approvers/);
  await update(A, adj, { id: g.id, inDay: day(1), outDay: day(4), name: 'Lt Col Rao', guests: 2 });
  const row = await bk(k, 'bk_bookings', A).where({ id: g.id }).first();
  assert.equal(row.changed_what, 'dates / timings, guests');
  assert.equal(istDay(row.end_at), day(4));
});

test('mess staff mark arrivals and departures; leaving early frees the room, and undo brings it back', async () => {
  const { mark, bill, occupancy } = await import('../lib/booking.js');
  const { id: r1 } = await saveRoom(A, co, { name: 'Room 1' });
  const g = await ask(co, -1, 3, { roomId: r1 });
  await assert.rejects(mark(A, officer, { id: g.id, what: 'arrived' }), /Only mess staff/);
  await assert.rejects(mark(A, mess, { id: g.id, what: 'departed' }), /arrived first/);
  await assert.rejects(mark(A, mess, { id: g.id, what: 'arrived', at: new Date(Date.now() + 3600e3).toISOString() }), /still to come/);
  await mark(A, mess, { id: g.id, what: 'arrived' });
  await mark(A, mess, { id: g.id, what: 'departed' });
  let row = await bk(k, 'bk_bookings', A).where({ id: g.id }).first();
  assert.ok(row.planned_end_at, 'the booked check-out is kept');
  assert.ok(new Date(row.end_at) <= new Date(Date.now() + 1000), 'the room is free from now (stored to the second)');
  const later = await ask(co, 1, 2, { roomId: r1 }); // someone takes the freed room
  await assert.rejects(mark(A, mess, { id: g.id, what: 'departed', on: false }), /given to/);
  await cancel(A, co, { id: later.id, reason: 'x' });
  await mark(A, mess, { id: g.id, what: 'departed', on: false });
  row = await bk(k, 'bk_bookings', A).where({ id: g.id }).first();
  assert.equal(row.planned_end_at, null);
  assert.equal(istDay(row.end_at), day(3));
  await assert.rejects(mark(B, otherCo, { id: g.id, what: 'arrived' }), /not found/);
  // bill
  await assert.rejects(bill(A, mess, { id: g.id, amount: '12.5', status: 'paid', mode: 'cash' }), /whole rupees/);
  await assert.rejects(bill(A, mess, { id: g.id, amount: '2400', status: 'paid' }), /how it was paid/);
  await bill(A, mess, { id: g.id, amount: '2400', status: 'paid', mode: 'upi' });
  assert.deepEqual((await bookingData(A, mess)).bookings[0].bill.amount, 2400);
  assert.equal((await bookingData(A, officer)).bookings[0].bill, null, 'officers do not see bills');
  // occupancy
  const { text } = await occupancy(A, mess);
  assert.match(text, /Room 1: Lt Col Rao \(till /);
});
