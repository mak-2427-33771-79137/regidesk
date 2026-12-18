import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { saveRoom, fromIst, istDay, addDays, bookingData } from '../lib/booking.js';
import { messRates, saveMessRates, guestBill, saveGuestBill, monthGuests, defaultMeals, nightsOf } from '../lib/messbill.js';
import { clearUnitSettingsCache } from '../lib/settings.js';

after(closeDb);
let k, A, B, officer, co, mess, otherMess, r1, suite;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const stay = async (unit, room, from, to, extra = {}) => {
  const [id] = await bkInsert(k, 'bk_bookings', unit, { room_id: room, kind: 'guest', status: 'confirmed', guest_rank: 'Brig', guest_name: 'S. Menon', start_at: from, end_at: to, created_at: new Date(), ...extra });
  return id;
};

beforeEach(async () => {
  k = await freshDb();
  clearUnitSettingsCache();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  officer = await user(A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  mess = await user(A, { name: 'Mess Hav', mobile: '9811111113', role: 'mess' });
  otherMess = await user(B, { name: 'Other Mess', mobile: '9811111113', role: 'mess' });
  r1 = (await saveRoom(A, co, { name: 'Room 1' })).id;
  suite = (await saveRoom(A, co, { name: 'VIP Suite' })).id;
});

test('rates: per unit, only command changes them, checked', async () => {
  assert.equal((await messRates(A)).daily, 0);
  await assert.rejects(saveMessRates(A, mess, { daily: 180 }), /Only the CO/);
  await assert.rejects(saveMessRates(A, co, { daily: '12.5' }), /whole rupees/);
  await assert.rejects(saveMessRates(A, co, { dueDays: 0 }), /between 1 and 60/);
  await assert.rejects(saveMessRates(A, co, { upi: 'nope' }), /UPI ID/);
  await assert.rejects(saveMessRates(A, co, { subs: [{ name: '', amount: 300 }] }), /name/);
  await saveMessRates(A, co, {
    daily: '180', breakfast: 120, lunch: 220, dinner: '260', tea: '', dueDays: 10, upi: 'mess21@sbi', pmc: 'Capt N. Meitei',
    subs: [{ name: 'Mess subscription', amount: '800' }, { name: '', amount: '' }], rooms: { [r1]: 800, [suite]: '1,500', 99999: 5 },
  });
  const r = await messRates(A);
  assert.equal(r.daily, 180);
  assert.equal(r.dinner, 260);
  assert.deepEqual(r.subs, [{ name: 'Mess subscription', amount: 800 }]);
  assert.deepEqual(r.rooms, { [r1]: 800, [suite]: 1500 }, 'a room of no unit is dropped');
  assert.equal((await messRates(B)).daily, 0, 'another unit keeps its own rates');
  assert.equal((await bookingData(A, co)).messRates.daily, 180);
  assert.equal((await bookingData(A, mess)).messRates, null, 'only command sees the rates');
  assert.equal((await bookingData(A, mess)).can.bills, true);
  assert.equal((await bookingData(A, officer)).can.bills, false);
});

test('meals and nights follow the arrival and leaving times', () => {
  const row = { start_at: fromIst('2026-12-17', '14:00'), end_at: fromIst('2026-12-20', '10:00') };
  assert.equal(nightsOf(row), 3);
  assert.deepEqual(defaultMeals(row), { '2026-12-17': 'LD', '2026-12-18': 'BLD', '2026-12-19': 'BLD', '2026-12-20': 'B' });
  // marked times win: arrived late in the evening, left after lunch
  const marked = { ...row, arrived_at: fromIst('2026-12-17', '19:30'), departed_at: fromIst('2026-12-20', '15:00') };
  assert.deepEqual(defaultMeals(marked), { '2026-12-17': 'D', '2026-12-18': 'BLD', '2026-12-19': 'BLD', '2026-12-20': 'BL' });
  assert.equal(nightsOf({ start_at: fromIst('2026-12-17', '10:00'), end_at: fromIst('2026-12-17', '18:00') }), 1, 'a day visit counts one night');
});

test('guest bill: worked out, saved as made, paid; only mess staff and approvers; per unit', async () => {
  await saveMessRates(A, co, { breakfast: 120, lunch: 220, dinner: 260, rooms: { [suite]: 1500 } });
  const id = await stay(A, suite, fromIst('2026-12-17', '14:00'), fromIst('2026-12-20', '10:00'), { guest_mobile: '9876543210', unit: 'HQ 57 Mtn Div' });
  await assert.rejects(guestBill(A, officer, { id }), /Only mess staff/);
  await assert.rejects(guestBill(B, otherMess, { id }), /not found/, 'another unit cannot reach it');
  let { bill } = await guestBill(A, mess, { id });
  assert.equal(bill.saved, false);
  assert.equal(bill.rent, 4500);
  assert.equal(bill.mealsTotal, 480 + 600 + 600 + 120);
  assert.equal(bill.total, 4500 + 1800);
  // change a day's meals, add laundry, mark paid by UPI
  await assert.rejects(saveGuestBill(A, mess, { id, meals: { '2026-12-25': 'B' } }), /outside the stay/);
  await assert.rejects(saveGuestBill(A, mess, { id, extras: [{ name: '', amount: 5 }] }), /name/);
  await assert.rejects(saveGuestBill(A, mess, { id, status: 'paid' }), /how it was paid/);
  ({ bill } = await saveGuestBill(A, mess, { id, meals: { ...bill.meals, '2026-12-20': 'BL' }, extras: [{ name: 'Laundry', amount: '300' }], status: 'paid', mode: 'upi' }));
  assert.equal(bill.saved, true);
  assert.equal(bill.total, 4500 + 2020 + 300);
  assert.equal(bill.status, 'paid');
  const row = await bk(k, 'bk_bookings', A).where({ id }).first();
  assert.equal(row.bill_amount, 6820);
  assert.ok(row.bill_paid_at);
  // a later rate change leaves the saved bill as it was, until it is made again with today's rates
  await saveMessRates(A, co, { breakfast: 150, lunch: 220, dinner: 260, rooms: { [suite]: 2000 } });
  assert.equal((await guestBill(A, mess, { id })).bill.total, 6820);
  ({ bill } = await saveGuestBill(A, mess, { id, fresh: true }));
  assert.equal(bill.rent, 6000);
  assert.equal(bill.extrasTotal, 300, 'extras are kept');
  // not paid again
  ({ bill } = await saveGuestBill(A, co, { id, status: 'unpaid' }));
  assert.equal(bill.status, 'unpaid');
  assert.equal((await bk(k, 'bk_bookings', A).where({ id }).first()).bill_paid_at, null);
});

test('month: stays that end in the month, with totals', async () => {
  await saveMessRates(A, co, { dinner: 200, breakfast: 100, rooms: { [r1]: 800 } });
  const a = await stay(A, r1, fromIst('2026-12-10', '18:00'), fromIst('2026-12-12', '09:30'));
  await stay(A, r1, fromIst('2026-11-28', '18:00'), fromIst('2026-12-01', '09:30'), { guest_name: 'Rao' });
  await stay(A, r1, fromIst('2026-12-30', '18:00'), fromIst('2027-01-02', '09:30'), { guest_name: 'Next month' });
  await stay(A, r1, fromIst('2026-12-14', '18:00'), fromIst('2026-12-15', '09:30'), { status: 'cancelled' });
  await stay(B, r1, fromIst('2026-12-14', '18:00'), fromIst('2026-12-15', '09:30'));
  await assert.rejects(monthGuests(A, mess, { month: '2026-13' }), /Pick a month/);
  await saveGuestBill(A, mess, { id: a, status: 'paid', mode: 'cash' });
  const m = await monthGuests(A, mess, { month: '2026-12' });
  assert.deepEqual(m.bills.map((x) => x.who), ['Brig Rao', 'Brig S. Menon']);
  // a: 2 nights × 800 + dinner, breakfast + dinner, breakfast = 1600 + 600
  assert.equal(m.bills[1].total, 2200);
  assert.equal(m.totals.paid, 2200);
  assert.equal(m.totals.paidCount, 1);
  assert.equal(m.totals.dueCount, 1);
  assert.equal(m.ratesSet, true);
});
