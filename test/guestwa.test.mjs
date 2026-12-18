import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { setWaSender } from '../lib/wa.js';
import { setPlatformDomain } from '../lib/platform.js';
import { saveRoom, requestRoom, decide, cancel, update, bookingData, istDay, addDays } from '../lib/booking.js';
import { saveGuestWa, tick, sendNow, guestPage } from '../lib/guestwa.js';

after(closeDb);
let k, A, B, officer, co, mess, coB, r1, sent;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const day = (n) => addDays(istDay(), n);
const row = (id, u = A) => bk(k, 'bk_bookings', u).where({ id }).first();
const ask = (n, m, extra = {}) => requestRoom(A, officer, { inDay: day(n), outDay: day(m), inHm: '14:00', outHm: '10:00', rank: 'Lt Col', name: 'Rao', mobile: '98765 43210', ...extra });

beforeEach(async () => {
  k = await freshDb();
  sent = [];
  setWaSender(async (m) => { sent.push(m); return { id: 'wamid.' + sent.length }; });
  await setPlatformDomain('regidesk.in', 'test');
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first(); B = await k('units').where({ id: b }).first();
  officer = await user(A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  mess = await user(A, { name: 'Mess Hav', mobile: '9811111113', role: 'mess' });
  coB = await user(B, { rank: 'Col', name: 'B. CO', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  ({ id: r1 } = await saveRoom(A, co, { name: 'Room 1' }));
});

test('off by default: nothing goes, and the booking says so', async () => {
  const { id } = await ask(1, 3);
  const r = await decide(A, co, { id, decision: 'approve', roomId: r1 });
  assert.equal(r.wa, 'off');
  assert.equal(sent.length, 0);
  const d = await bookingData(A, co);
  assert.deepEqual(d.guestWa, { on: false, delay: 10, place: "21 Sikh Officers' Mess" });
  assert.equal(d.bookings.find((b) => b.id === id).wa.status, 'off');
});

test('on, after 10 minutes: due, sent by the worker once, never the room; another unit is untouched', async () => {
  await assert.rejects(saveGuestWa(A, officer, { on: true }), /Only the CO/);
  await saveGuestWa(A, co, { on: true, place: '21 Sikh Mess, Jalandhar' });
  const { id } = await ask(1, 3);
  const r = await decide(A, co, { id, decision: 'approve', roomId: r1 });
  assert.equal(r.wa, 'scheduled');
  const due = new Date((await row(id)).wa_due_at);
  assert.equal((await tick(new Date(due.getTime() - 60e3))).sent, 0, 'not before it is due');
  assert.equal((await tick(new Date(due.getTime() + 1000))).sent, 1);
  assert.equal((await tick(new Date(due.getTime() + 120e3))).sent, 0, 'never twice');
  assert.equal(sent.length, 1);
  const m = sent[0];
  assert.equal(m.tplKey, 'guest_confirm');
  assert.equal(m.to10, '9876543210');
  assert.equal(m.unit.id, A.id);
  assert.equal(m.vars[0], 'Lt Col Rao');
  assert.equal(m.vars[1], '21 Sikh Mess, Jalandhar');
  assert.match(m.vars[2], /, 1400h$/);
  assert.ok(!m.vars.join(' ').includes('Room 1'), 'the room is never told');
  const b = await row(id);
  assert.match(m.vars[4], new RegExp(`^https://21sikh\\.regidesk\\.in/g/${b.token}$`));
  assert.equal(b.wa_status, 'sent');
  const logged = await bk(k, 'bk_wa', A).where({ booking_id: id }).first();
  assert.equal(logged.tpl, 'guest_confirm');
  // the guest's page: only through this unit's address
  assert.equal((await guestPage(A, b.token)).arrival, m.vars[2]);
  assert.equal(await guestPage(B, b.token), null);
});

test('at once; then a change of dates and a cancellation are told; a cancel before it went stops it', async () => {
  await saveGuestWa(A, co, { on: true, delay: 0 });
  const booked = await requestRoom(A, co, { inDay: day(2), outDay: day(4), name: 'Maj Gill', mobile: '9876500000', roomId: r1 });
  assert.equal(booked.wa, 'sent');
  assert.equal(sent.length, 1);
  const ch = await update(A, co, { id: booked.id, inDay: day(3), outDay: day(4), name: 'Maj Gill', mobile: '9876500000' });
  assert.equal(ch.wa, 'sent');
  assert.equal(sent[1].tplKey, 'guest_change');
  const same = await update(A, co, { id: booked.id, inDay: day(3), outDay: day(4), name: 'Maj Gill', mobile: '9876500000', special: 'Veg' });
  assert.equal(same.wa, null, 'no message when the dates did not change');
  const c = await cancel(A, co, { id: booked.id, reason: 'Course postponed' });
  assert.equal(c.wa, 'sent');
  assert.equal(sent[2].tplKey, 'guest_cancel');
  assert.equal((await guestPage(A, (await row(booked.id)).token)).status, 'cancelled');
  // a confirmation still waiting is stopped, and nothing goes
  await saveGuestWa(A, co, { delay: 30 });
  const { id } = await ask(5, 6);
  await decide(A, co, { id, decision: 'approve', roomId: r1 });
  assert.equal((await cancel(A, co, { id, reason: 'Not coming' })).wa, 'stopped');
  assert.equal((await tick(new Date(Date.now() + 3600e3))).sent, 0);
  assert.equal(sent.length, 3);
});

test('send now (approvers and mess staff), no number, and units that are not live', async () => {
  const { id } = await ask(1, 2, { mobile: '' });
  await decide(A, co, { id, decision: 'approve', roomId: r1 });
  assert.equal((await row(id)).wa_status, 'no number');
  await assert.rejects(sendNow(A, mess, { id }), /no guest mobile/);
  await bk(k, 'bk_bookings', A).where({ id }).update({ guest_mobile: '9876543210' });
  await assert.rejects(sendNow(A, officer, { id }), /Only approvers/);
  await sendNow(A, mess, { id });
  assert.equal((await row(id)).wa_status, 'sent');
  await assert.rejects(sendNow(B, coB, { id }), /Only a confirmed/, 'another unit cannot send it');
  // a unit still setting up: held
  await k('units').where({ id: A.id }).update({ status: 'setup' });
  const setup = { ...A, status: 'setup' };
  await saveGuestWa(setup, co, { on: true, delay: 0 });
  const r = await requestRoom(setup, co, { inDay: day(8), outDay: day(9), name: 'Capt Dev', mobile: '9876511111', roomId: r1 });
  assert.equal(r.wa, 'held');
  assert.equal(sent.length, 1);
});
