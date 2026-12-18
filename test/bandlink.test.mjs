import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { istDay, addDays, fromIst } from '../lib/booking.js';
import { setWaSender } from '../lib/wa.js';
import { setPlatformSetting } from '../lib/platform.js';
import { askPay, payPage, uploadShot, shotFile, saveBandAccount } from '../lib/bandlink.js';
import { markPay, bandPays } from '../lib/bandpay.js';

process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rdfiles-'));
after(closeDb);
let k, A, B, co, pri, officer, sent;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const day = (n) => addDays(istDay(), n);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const band = async (unit, extra = {}) => {
  const [id] = await bkInsert(k, 'bk_bands', unit, { band: 'jazz', status: 'confirmed', occasion: 'Guest night', start_at: fromIst(day(5), '19:00'), end_at: fromIst(day(5), '22:00'), time_tbc: false, created_at: new Date(), category: 'serving', contact_name: 'Mrs Rao', contact_mobile: '9876500001', ...extra });
  return id;
};

beforeEach(async () => {
  k = await freshDb();
  await setPlatformSetting('domain', 'regidesk.in');
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '9gr', name: '9 GR', status: 'setup' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  pri = await user(A, { rank: 'Hav', name: 'Clerk', mobile: '9811111124', role: 'pri' });
  officer = await user(A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  sent = [];
  setWaSender(async (m) => { sent.push(m); return { id: `w${sent.length}` }; });
});

test('ask for the advance: WhatsApp with the page link; not for officers, not before the unit is live', async () => {
  const id = await band(A);
  await assert.rejects(askPay(A, officer, { id, what: 'advance' }), /Only the PRI clerk/);
  const r = await askPay(A, pri, { id, what: 'advance' });
  assert.match(r.link, /^https:\/\/21sikh\.regidesk\.in\/p\/[\w-]{12}$/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].tplKey, 'band_pay');
  assert.equal(sent[0].vars[3], '₹5,000');
  assert.equal(sent[0].vars[4], r.link);
  const row = await bk(k, 'bk_bands', A).where({ id }).first();
  assert.equal(row.pay_status, 'asked');
  // asking again keeps the same link
  assert.equal((await askPay(A, pri, { id, what: 'advance' })).link, r.link);
  await assert.rejects(askPay(A, pri, { id, what: 'balance' }), /advance first/);
  const other = await band(B);
  const priB = await user(B, { rank: 'Hav', name: 'B', mobile: '9811111125', role: 'pri' });
  await assert.rejects(askPay(B, priB, { id: other, what: 'advance' }), /not live/);
  const noMob = await band(A, { contact_mobile: null });
  await assert.rejects(askPay(A, pri, { id: noMob, what: 'advance' }), /no contact mobile/);
});

test('the page: only this unit, amount and account; the screenshot upload is checked and shown to the PRI clerk', async () => {
  const id = await band(A);
  const { link } = await askPay(A, pri, { id, what: 'advance' });
  const token = link.split('/p/')[1];
  assert.equal(await payPage(B, token), null, 'another unit cannot open it');
  assert.equal(await payPage(A, 'nope'), null);
  await saveBandAccount(A, co, { accName: '21 Sikh Regt Fund', accNo: '1234567890', ifsc: 'sbin0001234', bank: 'SBI Meerut' });
  await assert.rejects(saveBandAccount(A, pri, { accName: 'x' }), /Only the CO/);
  await assert.rejects(saveBandAccount(A, co, { accNo: '12', accName: 'x', ifsc: 'SBIN0001234' }), /6 to 20 digits/);
  let p = await payPage(A, token);
  assert.equal(p.due, 'advance');
  assert.equal(p.amount, 5000);
  assert.deepEqual(p.account, ['21 Sikh Regt Fund', 'A/c 1234567890', 'IFSC SBIN0001234', 'SBI Meerut']);
  await assert.rejects(uploadShot(A, token, { buf: Buffer.from('hello world, not an image'), type: 'image/png' }), /Only a photo/);
  await assert.rejects(uploadShot(B, token, { buf: PNG, type: 'image/png' }), /not found/);
  await uploadShot(A, token, { buf: PNG, type: 'image/png', ref: 'UTR 998877' });
  assert.equal(sent.at(-1).tplKey, 'band_got');
  p = await payPage(A, token);
  assert.equal(p.uploaded, true);
  const money = (await bandPays(A, pri, { id })).money;
  assert.equal(money.check, true);
  assert.equal(money.shots.advance.ref, 'UTR 998877');
  assert.equal((await shotFile(A, pri, id, false)).type, 'image/png');
  await assert.rejects(shotFile(A, officer, id, false), /Not allowed/);
  // marked: the page moves on to the balance
  await markPay(A, pri, { id, kind: 'advance', mode: 'upi', amount: 5000, day: istDay(), ref: 'UTR998877' });
  p = await payPage(A, token);
  assert.equal(p.due, 'balance');
  assert.equal(p.amount, 15000);
  assert.equal(p.uploaded, false);
  const bal = await askPay(A, pri, { id, what: 'balance' });
  assert.equal(sent.at(-1).tplKey, 'band_bal');
  assert.equal(sent.at(-1).vars[3], '₹15,000');
  assert.equal(bal.link, link);
});
