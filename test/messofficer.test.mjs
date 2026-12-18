import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { istDay, bookingData } from '../lib/booking.js';
import { saveMessRates } from '../lib/messbill.js';
import { monthOfficers, generateOfficerBills, officerBill, saveOfficerBill, sendOfficerBills, myMessBills, daysIn } from '../lib/messofficer.js';
import { clearUnitSettingsCache } from '../lib/settings.js';

after(closeDb);
let k, A, B, co, maj, capt, mess, viewer, otherMess;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };

beforeEach(async () => {
  k = await freshDb();
  clearUnitSettingsCache();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  maj = await user(A, { rank: 'Maj', name: 'K. Sharma', mobile: '9811111112', role: 'officer' });
  capt = await user(A, { rank: 'Capt', name: 'N. Meitei', mobile: '9811111114', role: 'officer' });
  mess = await user(A, { name: 'Mess Hav', mobile: '9811111113', role: 'mess' });
  viewer = await user(A, { name: 'Clerk', mobile: '9811111115', role: 'viewer' });
  await user(A, { rank: 'Lt', name: 'Gone', mobile: '9811111116', role: 'officer', status: 'removed' });
  otherMess = await user(B, { name: 'Other Mess', mobile: '9811111113', role: 'mess' });
  await saveMessRates(A, co, { daily: 180, subs: [{ name: 'Mess subscription', amount: 800 }, { name: 'Silver fund', amount: 400 }], upi: 'mess21@sbi', dueDays: 10 });
});

test('generate: a draft for each active officer, once; not for a month to come; per unit', async () => {
  assert.equal(daysIn('2026-02'), 28);
  await assert.rejects(generateOfficerBills(A, maj, { month: '2026-11' }), /Only mess staff/);
  await assert.rejects(generateOfficerBills(A, mess, { month: '2099-01' }), /not started/);
  const r = await generateOfficerBills(A, mess, { month: '2026-11' });
  assert.equal(r.made, 3, 'CO and two officers; not mess staff, viewers or people removed');
  assert.equal((await generateOfficerBills(A, mess, { month: '2026-11' })).made, 0, 'made once');
  const m = await monthOfficers(A, mess, { month: '2026-11' });
  assert.deepEqual(m.bills.map((x) => x.who), ['Capt N. Meitei', 'Col R. Singh', 'Maj K. Sharma']);
  const sharma = m.bills.find((x) => x.who === 'Maj K. Sharma');
  assert.equal(sharma.messing, 30 * 180);
  assert.equal(sharma.total, 5400 + 1200);
  assert.equal(sharma.status, 'draft');
  assert.equal(sharma.mobile, '9811111112');
  assert.equal(m.totals.drafts, 3);
  assert.deepEqual(m.missing, []);
  assert.equal((await monthOfficers(B, otherMess, { month: '2026-11' })).bills.length, 0, 'another unit sees none');
  await assert.rejects(officerBill(B, otherMess, { id: sharma.id }), /not found/);
});

test('days away, extras, paid; a paid bill is locked; last month not paid is brought forward', async () => {
  await generateOfficerBills(A, mess, { month: '2026-11' });
  const id = (await monthOfficers(A, mess, { month: '2026-11' })).bills.find((x) => x.userId === maj.id).id;
  await assert.rejects(saveOfficerBill(A, mess, { id, away: ['2026-12-01'] }), /outside the month/);
  await assert.rejects(saveOfficerBill(A, mess, { id, extras: [{ name: '', amount: 50 }] }), /name/);
  await assert.rejects(saveOfficerBill(A, viewer, { id, away: [] }), /Only mess staff/);
  let { bill } = await saveOfficerBill(A, mess, { id, away: ['2026-11-24', '2026-11-24', '2026-11-03'], extras: [{ name: 'Bar chits', amount: '2,140' }, { name: 'Canteen', amount: 580 }] });
  assert.deepEqual(bill.away, ['2026-11-03', '2026-11-24']);
  assert.equal(bill.dined, 28);
  assert.equal(bill.total, 28 * 180 + 1200 + 2720);
  ({ bill } = await saveOfficerBill(A, mess, { id, status: 'sent' }));
  assert.equal(bill.status, 'sent');
  assert.ok(bill.sentAt);
  // the officer sees their own sent bill, and not someone else's
  assert.equal((await myMessBills(A, maj)).bills.length, 1);
  assert.equal((await officerBill(A, maj, { id })).bill.total, bill.total);
  await assert.rejects(officerBill(A, capt, { id }), /not found/);
  // December: Sharma's November bill is not paid, so it comes forward
  const dec = istDay().slice(0, 7) >= '2026-12' ? '2026-12' : null;
  if (dec) {
    await generateOfficerBills(A, mess, { month: dec });
    const d = (await monthOfficers(A, mess, { month: dec })).bills.find((x) => x.userId === maj.id);
    assert.equal(d.brought, bill.total);
    assert.equal(d.total, 31 * 180 + 1200 + bill.total);
  }
  // paid: needs how; then locked until marked not paid
  await assert.rejects(saveOfficerBill(A, mess, { id, status: 'paid' }), /how it was paid/);
  ({ bill } = await saveOfficerBill(A, co, { id, status: 'paid', mode: 'upi' }));
  assert.equal(bill.status, 'paid');
  assert.equal(bill.paidBy, 'Col R. Singh');
  await assert.rejects(saveOfficerBill(A, mess, { id, away: [] }), /Mark it not paid/);
  ({ bill } = await saveOfficerBill(A, mess, { id, status: 'sent' }));
  assert.equal(bill.paidAt, null);
});

test('mark all drafts sent; who sees the tabs', async () => {
  await generateOfficerBills(A, mess, { month: '2026-11' });
  const id = (await monthOfficers(A, mess, { month: '2026-11' })).bills[0].id;
  await saveOfficerBill(A, mess, { id, status: 'paid', mode: 'cash' });
  assert.equal((await sendOfficerBills(A, mess, { month: '2026-11' })).sent, 2);
  const m = await monthOfficers(A, mess, { month: '2026-11' });
  assert.deepEqual(m.bills.map((x) => x.status).sort(), ['paid', 'sent', 'sent']);
  assert.equal((await bookingData(A, maj)).can.myBills, true);
  assert.equal((await bookingData(A, maj)).can.bills, false);
  assert.equal((await bookingData(A, mess)).can.bills, true);
});
