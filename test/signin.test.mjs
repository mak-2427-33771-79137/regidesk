import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bkInsert, bk } from '../lib/unit.js';
import { setWaSender } from '../lib/wa.js';
import { setUnitSetting } from '../lib/settings.js';
import { requestCode, verifyCode, userFromToken, endSession, userOut } from '../lib/signin.js';

after(closeDb);
let k, A, B, sent;
const unit = async (id) => k('units').where({ id }).first();

beforeEach(async () => {
  k = await freshDb();
  sent = [];
  setWaSender(async (m) => { sent.push(m); return { id: 'wamid.' + sent.length }; });
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await unit(a); B = await unit(b);
  await bkInsert(k, 'bk_users', A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  await bkInsert(k, 'bk_users', A, { name: 'K. Gill', rank: 'Maj', mobile: '9811111111', role: 'approver', approver_kind: 'super' });
  await bkInsert(k, 'bk_users', A, { name: 'P. Nair', mobile: '9822222222', status: 'pending' });
});
const lastCode = () => sent.at(-1).vars[0];

test('an approved officer gets a code on WhatsApp and signs in with it', async () => {
  const r = await requestCode(A, '+91 98123 45678');
  assert.equal(r.state, 'sent');
  assert.match(r.to, /5678$/);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].to10, '9812345678');
  const { user, token } = await verifyCode(A, '9812345678', lastCode());
  assert.equal(user.name, 'A. Sharma');
  const me = await userFromToken(A, token);
  assert.equal(me.id, user.id);
  assert.equal(userOut(me).mobile.endsWith('5678'), true);
  assert.equal(userOut(me).mobile.includes('98123'), false, 'the full mobile is not sent to the browser');
  const log = await bk(k, 'bk_wa', A).first();
  assert.equal(log.body, 'Sign-in code sent', 'the code itself is never stored');
});

test('no WhatsApp goes to a number the unit has not approved', async () => {
  assert.equal((await requestCode(A, '9899999999')).state, 'unknown');
  assert.equal((await requestCode(A, '9822222222')).state, 'pending');
  assert.equal(sent.length, 0);
  await assert.rejects(requestCode(A, '12345'), /10-digit/);
});

test('a code and a session from one unit do nothing in another', async () => {
  await bkInsert(k, 'bk_users', B, { name: 'A. Sharma', mobile: '9812345678' }); // same officer, both units
  await requestCode(A, '9812345678');
  const code = lastCode();
  await assert.rejects(verifyCode(B, '9812345678', code), /expired|not right/);
  const { token } = await verifyCode(A, '9812345678', code);
  assert.equal(await userFromToken(B, token), null);
  assert.ok(await userFromToken(A, token));
});

test('wrong codes, expired codes and too many requests are refused', async () => {
  await requestCode(A, '9812345678');
  const good = lastCode();
  const bad = good === '000000' ? '111111' : '000000';
  for (let i = 0; i < 5; i++) await assert.rejects(verifyCode(A, '9812345678', bad), /not right/);
  await assert.rejects(verifyCode(A, '9812345678', good), /Too many wrong/);
  await requestCode(A, '9812345678', { resend: true });
  const later = new Date(Date.now() + 11 * 60e3);
  await assert.rejects(verifyCode(A, '9812345678', lastCode(), { now: later }), /expired/);
  for (let i = 0; i < 3; i++) await requestCode(A, '9812345678', { resend: true });
  await assert.rejects(requestCode(A, '9812345678', { resend: true }), /Too many codes/);
});

test('a code is used once, and signing out ends the session', async () => {
  await requestCode(A, '9812345678');
  const code = lastCode();
  const { token } = await verifyCode(A, '9812345678', code);
  await assert.rejects(verifyCode(A, '9812345678', code), /expired/);
  await endSession(A, token);
  assert.equal(await userFromToken(A, token), null);
});

test('a unit still setting up lets only its Super Admins in; a paused unit lets nobody in', async () => {
  await k('units').where({ id: A.id }).update({ status: 'setup' });
  A = await unit(A.id);
  assert.equal((await requestCode(A, '9812345678')).state, 'not_open');
  assert.equal((await requestCode(A, '9811111111')).state, 'sent');
  const { token } = await verifyCode(A, '9811111111', lastCode());
  await k('units').where({ id: A.id }).update({ status: 'suspended' });
  A = await unit(A.id);
  assert.equal(await userFromToken(A, token), null);
  await assert.rejects(requestCode(A, '9811111111'), /paused/);
});

test('sessions last as long as the unit says, 180 days unless set', async () => {
  await requestCode(A, '9812345678');
  const { token } = await verifyCode(A, '9812345678', lastCode());
  assert.ok(await userFromToken(A, token, new Date(Date.now() + 179 * 86400e3)));
  assert.equal(await userFromToken(A, token, new Date(Date.now() + 181 * 86400e3)), null);
  await setUnitSetting(A, 'session_days', '7');
  await requestCode(A, '9812345678', { resend: true });
  const t2 = (await verifyCode(A, '9812345678', lastCode())).token;
  assert.equal(await userFromToken(A, t2, new Date(Date.now() + 8 * 86400e3)), null);
});

test('when WhatsApp cannot send, the person is told and nothing is saved as sent', async () => {
  setWaSender(async () => { throw new Error('Meta is down'); });
  await assert.rejects(requestCode(A, '9812345678'), /could not be sent: Meta is down/);
  assert.equal((await bk(k, 'bk_wa', A).first()).status, 'failed');
  assert.equal(await bk(k, 'bk_otps', A).first(), undefined);
});

test('the shared number can come from environment variables, which win over the stored setting', async () => {
  const { envMeta } = await import('../lib/wa.js');
  assert.deepEqual(envMeta({ WA_PHONE_ID: ' 123 ', WA_TOKEN: 'tok', WA_WABA_ID: '', WA_APP_SECRET: undefined }), { phoneId: '123', token: 'tok' });
  assert.deepEqual(envMeta({}), {});
});
