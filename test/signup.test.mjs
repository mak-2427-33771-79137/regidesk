import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk } from '../lib/unit.js';
import { setWaSender } from '../lib/wa.js';
import { setPlatformDomain } from '../lib/platform.js';
import { slugFree, startSignup, finishSignup, suggestSlug } from '../lib/signup.js';
import { requestCode, verifyCode } from '../lib/signin.js';

after(closeDb);
let k, sent;
const form = (x = {}) => ({ unitName: '21 Sikh', slug: '21sikh', rank: 'Maj', name: 'K. Gill', mobile: '9812345678', ...x });
const lastCode = () => sent.at(-1).vars[0];

beforeEach(async () => {
  k = await freshDb();
  sent = [];
  setWaSender(async (m) => { sent.push(m); return { id: 'wamid.' + sent.length }; });
  await setPlatformDomain('regidesk.in', 'test');
});

test('addresses: suggested from the name, checked for rules and for other units', async () => {
  assert.equal(suggestSlug('21 Sikh (LI)'), '21sikhli');
  assert.equal((await slugFree('ab')).ok, false);
  assert.equal((await slugFree('admin')).ok, false);
  assert.equal((await slugFree('21sikh')).ok, true);
  await k('units').insert({ slug: '21sikh', name: 'Taken' });
  assert.match((await slugFree('21sikh')).problem, /Another unit/);
});

test('register: a WhatsApp code, then the unit and its Super Admin, who can sign in while it is set up', async () => {
  const s = await startSignup(form({ mobile: '+91 98123 45678' }));
  assert.equal(sent.length, 1);
  assert.equal(sent[0].unit, null, 'sent from the platform number');
  await assert.rejects(finishSignup({ id: s.id, code: '000000' === lastCode() ? '111111' : '000000' }), /not right/);
  const done = await finishSignup({ id: s.id, code: lastCode() });
  assert.equal(done.url, 'https://21sikh.regidesk.in/login');
  const unit = await k('units').where({ id: done.unitId }).first();
  assert.equal(unit.status, 'setup');
  const sup = await bk(k, 'bk_users', unit).first();
  assert.equal(sup.approver_kind, 'super');
  assert.equal(sup.mobile, '9812345678');
  await assert.rejects(finishSignup({ id: s.id, code: lastCode() }), /expired|already/, 'a sign-up is used once');
  // the Super Admin can sign in to the unit being set up
  await requestCode(unit, '9812345678');
  const { user } = await verifyCode(unit, '9812345678', lastCode());
  assert.equal(user.id, sup.id);
});

test('the address is checked again at the end, and sign-ups are limited', async () => {
  const a = await startSignup(form());
  const codeA = lastCode();
  const b = await startSignup(form({ mobile: '9811111111' }));
  await finishSignup({ id: b.id, code: lastCode() });
  await assert.rejects(finishSignup({ id: a.id, code: codeA }), /just taken/);
  assert.equal(await k('units').count('id as n').first().then((r) => Number(r.n)), 1);
  await assert.rejects(startSignup(form({ slug: 'other', name: '' })), /your name/);
  for (let i = 0; i < 4; i++) await startSignup(form({ slug: `u${i}nit`, mobile: '9822222222' }));
  await startSignup(form({ slug: 'u5nit', mobile: '9822222222' }));
  await assert.rejects(startSignup(form({ slug: 'u6nit', mobile: '9822222222' })), /Too many/);
});

test('when WhatsApp cannot send, nothing can be finished', async () => {
  setWaSender(async () => { throw new Error('Meta is down'); });
  await assert.rejects(startSignup(form()), /could not be sent: Meta is down/);
  const row = await k('unit_signups').first();
  assert.equal(row.code_hash, null);
});
