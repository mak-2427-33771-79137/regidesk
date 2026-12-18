import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { istDay, addDays, fromIst } from '../lib/booking.js';
import { bandData } from '../lib/bands.js';
import { bandFees, saveBandFees, bandMoney, markPay, settlePay, setNoCharge, bandPays } from '../lib/bandpay.js';
import { clearUnitSettingsCache } from '../lib/settings.js';

after(closeDb);
let k, A, B, co, adj, officer, pri, jazz;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const day = (n) => addDays(istDay(), n);
const band = async (unit, b, d0, d1, from, to, extra = {}) => {
  const [id] = await bkInsert(k, 'bk_bands', unit, { band: b, status: 'confirmed', occasion: `${b} ${d0}`, start_at: fromIst(d0, from), end_at: fromIst(d1, to), time_tbc: false, created_at: new Date(), category: 'serving', ...extra });
  return id;
};
const row = (id) => bk(k, 'bk_bands', A).where({ id }).first();

beforeEach(async () => {
  k = await freshDb();
  clearUnitSettingsCache();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '9gr', name: '9 GR', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  adj = await user(A, { rank: 'Maj', name: 'Adjt', mobile: '9811111112', role: 'approver', approver_kind: 'other' });
  officer = await user(A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  pri = await user(A, { rank: 'Hav', name: 'Clerk', mobile: '9811111124', role: 'pri' });
  jazz = await user(A, { rank: 'Hav', name: 'Jazz', mobile: '9811111121', role: 'jazz' });
});

test('fees: per unit, defaults, only command changes them; the total follows the hours played', async () => {
  const f0 = await bandFees(A);
  assert.equal(f0.jazzServing, 20000);
  await assert.rejects(saveBandFees(A, pri, { jazzServing: 1 }), /Only the CO/);
  await assert.rejects(saveBandFees(A, co, { hours: 0 }), /between 1 and 12/);
  await assert.rejects(saveBandFees(A, co, { jazzAdvance: 99999 }), /advance cannot be more/);
  await saveBandFees(A, co, { jazzServing: '24,000', extra: 4000, hours: 3 });
  const f = await bandFees(A);
  assert.equal(f.jazzServing, 24000);
  assert.equal((await bandFees(B)).jazzServing, 20000, 'another unit keeps its own fees');
  // two days: 3 h (included) and 5 h (2 more) → 24000 + 24000 + 2 × 4000
  const id = await band(A, 'jazz', day(-3), day(-2), '18:00', '21:00', { perf_hours: '[3,5]' });
  const m = bandMoney(await row(id), f);
  assert.equal(m.total, 56000);
  assert.equal(m.complete, true);
  assert.equal(bandMoney({ ...(await row(id)), category: 'retired' }, f).total, 2 * 30000 + 8000);
  assert.equal(bandMoney({ ...(await row(id)), nocharge: 1 }, f).total, 0);
});

test('payments: who may mark, UTR once per unit, cheque counts when cleared, remove takes it back', async () => {
  const id = await band(A, 'jazz', day(-2), day(-2), '18:00', '21:00', { perf_hours: '[2]' });
  const base = { id, kind: 'advance', mode: 'upi', amount: 5000, day: day(-1), ref: 'UTR 1234-5678' };
  await assert.rejects(markPay(A, officer, base), /Only the PRI clerk/);
  await assert.rejects(markPay(A, adj, base), /Only the PRI clerk/);
  await assert.rejects(markPay(B, pri, base), /not found/, 'another unit cannot reach it');
  await assert.rejects(markPay(A, pri, { ...base, day: day(1) }), /future/);
  await assert.rejects(markPay(A, pri, { ...base, ref: '' }), /UTR/);
  let r = await markPay(A, pri, base);
  assert.equal(r.money.advPaid, 5000);
  assert.equal(r.money.balance, 15000);
  assert.equal((await row(id)).pay_status, 'received');
  // the same UTR, written differently, is stopped unless it is a different payment
  await assert.rejects(markPay(A, pri, { ...base, kind: 'balance', ref: 'utr12345678' }), /already marked/);
  // a cheque: kept, not counted, until cleared
  r = await markPay(A, co, { id, kind: 'balance', mode: 'cheque', amount: 15000, day: day(0), ref: '004512', bank: 'SBI' });
  assert.equal(r.status, 'pending');
  assert.equal(r.money.balance, 15000);
  r = await settlePay(A, pri, { payId: r.id, outcome: 'cleared' });
  assert.equal(r.money.state, 'paid');
  // a refund cannot be more than what was paid
  await assert.rejects(markPay(A, pri, { id, kind: 'refund', mode: 'cash', amount: 30000, day: day(0), receivedBy: 'Capt Sharma' }), /cannot be more/);
  // removing the advance needs a reason and puts the money back
  const adv = (await bandPays(A, pri, { id })).marks.find((x) => x.kind === 'advance');
  await assert.rejects(settlePay(A, pri, { payId: adv.id, outcome: 'remove' }), /reason/);
  r = await settlePay(A, pri, { payId: adv.id, outcome: 'remove', reason: 'Wrong booking' });
  assert.equal(r.money.advPaid, 0);
  assert.equal(r.money.balance, 5000);
  // the UTR of a removed mark may be used again
  await markPay(A, pri, base);
  const pays = await bandPays(A, adj, { id });
  assert.equal(pays.can.mark, false, 'an approver sees the money but does not mark');
  assert.equal(pays.marks.length, 3);
});

test('No charge by the CO; payments due for the PRI clerk; band staff never see money', async () => {
  const past = await band(A, 'jazz', day(-2), day(-2), '18:00', '21:00');
  const soon = await band(A, 'pipe', day(3), day(3), '18:00', '20:00');
  const paid = await band(A, 'jazz', day(-4), day(-4), '18:00', '20:00', { pay_status: 'received', pay_credit_amount: 5000, bal_status: 'received', bal_amount: 15000 });
  const d = await bandData(A, pri);
  assert.deepEqual(d.dues.map((x) => x.id).sort(), [past, soon].sort());
  assert.equal(d.dues.find((x) => x.id === soon).money.state, 'advance');
  assert.equal(d.can.pay, true);
  assert.ok(d.list.every((x) => x.money));
  assert.ok(!(await bandData(A, jazz)).list.some((x) => x.money), 'band staff see no money');
  assert.ok(!(await bandData(A, officer)).list.some((x) => x.money));
  await assert.rejects(setNoCharge(A, adj, { id: past, on: true, note: 'x' }), /Only the CO/);
  await assert.rejects(setNoCharge(A, co, { id: past, on: true }), /reason/);
  const r = await setNoCharge(A, co, { id: past, on: true, note: 'Regimental function' });
  assert.equal(r.money.state, 'nocharge');
  assert.ok(!(await bandData(A, pri)).dues.some((x) => x.id === past || x.id === paid));
});
