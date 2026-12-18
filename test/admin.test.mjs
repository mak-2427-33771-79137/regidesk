import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bkInsert, resolveHost } from '../lib/unit.js';
import { setWaSender } from '../lib/wa.js';
import { setPlatformDomain, platformDomain } from '../lib/platform.js';
import { adminCode, adminVerify, adminFromToken, adminSignOut, listUnits, moveUnit, askLive, saveSettings, addAdmin, removeAdmin, unitContacts } from '../lib/admin.js';
import { requestCode } from '../lib/signin.js';

after(closeDb);
let k, sent;
const lastCode = () => sent.at(-1).vars[0];

async function unitWith(status = 'setup', slug = '21sikh') {
  const [id] = await k('units').insert({ slug, name: slug.toUpperCase(), status, created_at: new Date() });
  const unit = await k('units').where({ id }).first();
  await bkInsert(k, 'bk_users', unit, { rank: 'Maj', name: 'K. Gill', mobile: '9812345678', role: 'approver', approver_kind: 'super', status: 'active', created_at: new Date() });
  await bkInsert(k, 'bk_users', unit, { rank: 'Capt', name: 'A. Rao', mobile: '9811111112', role: 'officer', status: 'active', created_at: new Date() });
  const sup = { role: 'approver', approver_kind: 'super' };
  return { unit, sup };
}

async function signIn(mobile) {
  await adminCode(mobile);
  const token = await adminVerify(mobile, lastCode());
  return { token, admin: await adminFromToken(token) };
}

beforeEach(async () => {
  k = await freshDb();
  sent = [];
  setWaSender(async (m) => { sent.push(m); return { id: 'wamid.' + sent.length }; });
  await setPlatformDomain('regidesk.in', 'test');
  process.env.PLATFORM_ADMIN_MOBILE = '9800000001';
});

test('admin sign-in: the first admin comes from PLATFORM_ADMIN_MOBILE; nobody else gets a code', async () => {
  assert.equal((await adminCode('9811111111')).state, 'unknown');
  assert.equal(sent.length, 0, 'no WhatsApp to a number that is not an admin');
  const r = await adminCode('+91 98000 00001');
  assert.equal(r.state, 'sent');
  assert.equal(sent[0].unit, null, 'from the platform number');
  await assert.rejects(adminVerify('9800000001', lastCode() === '000000' ? '111111' : '000000'), /not right/);
  const { token, admin } = await signIn('9800000001');
  assert.equal(admin.mobile, '9800000001');
  await adminSignOut(token);
  assert.equal(await adminFromToken(token), null);
  // a second admin, then removing them ends their session
  const me = admin;
  await addAdmin({ name: 'Ops', mobile: '9800000002' });
  const two = await signIn('9800000002');
  await assert.rejects(removeAdmin(two.admin, two.admin.id), /yourself/);
  await removeAdmin(me, two.admin.id);
  assert.equal(await adminFromToken(two.token), null);
});

test('going live with approval: setup → asks (needs a room) → waiting → approved; officers can then sign in', async () => {
  const { unit, sup } = await unitWith('setup');
  assert.equal((await requestCode(unit, '9811111112')).state, 'not_open');
  await assert.rejects(askLive(unit, { role: 'officer' }), /Only the Super Admin/);
  await assert.rejects(askLive(unit, sup), /at least one room/);
  await bkInsert(k, 'bk_rooms', unit, { name: 'Room 1' });
  assert.equal((await askLive(unit, sup)).status, 'pending');
  const { admin } = await signIn('9800000001');
  const list = await listUnits({ status: 'pending' });
  assert.equal(list.units.length, 1);
  assert.deepEqual(list.counts, { pending: 1, setup: 0, live: 0, suspended: 0 });
  assert.equal((await unitContacts(unit.id))[0].mobile, '9812345678');
  await assert.rejects(moveUnit(admin, unit.id, 'back'), /Say why/);
  const back = await moveUnit(admin, unit.id, 'back', 'Add the VIP suite first');
  assert.equal(back.status, 'setup');
  assert.equal(back.reason, 'Add the VIP suite first');
  await askLive({ ...unit, status: 'setup' }, sup);
  const live = await moveUnit(admin, unit.id, 'approve');
  assert.equal(live.status, 'live');
  assert.equal(live.reason, null);
  assert.match(live.approvedBy, /Platform admin \(0001\)/);
  await assert.rejects(moveUnit(admin, unit.id, 'approve'), /Reload/);
  const now = await resolveHost('21sikh.regidesk.in');
  assert.equal(now.unit.status, 'live', 'the address cache is cleared');
  assert.equal((await requestCode(now.unit, '9811111112')).state, 'sent');
});

test('going live without approval, and pausing / restoring a unit', async () => {
  const { unit, sup } = await unitWith('setup');
  await bkInsert(k, 'bk_rooms', unit, { name: 'Room 1' });
  const { admin } = await signIn('9800000001');
  await saveSettings(admin, { approval: false });
  assert.equal((await askLive(unit, sup)).status, 'live');
  await assert.rejects(moveUnit(admin, unit.id, 'suspend'), /Say why/);
  await moveUnit(admin, unit.id, 'suspend', 'Asked by the CO');
  const paused = (await resolveHost('21sikh.regidesk.in')).unit;
  await assert.rejects(requestCode(paused, '9812345678'), /paused/);
  await moveUnit(admin, unit.id, 'restore');
  assert.equal((await resolveHost('21sikh.regidesk.in')).unit.status, 'live');
});

test('units list pages through 50 at a time; the platform address is changed from settings', async () => {
  await k('units').insert(Array.from({ length: 53 }, (_, i) => ({ slug: `u${i}x`, name: `U ${i}`, status: 'live', created_at: new Date() })));
  const p1 = await listUnits({ status: 'live' });
  assert.equal(p1.units.length, 50);
  const p2 = await listUnits({ status: 'live', before: p1.more });
  assert.equal(p2.units.length, 3);
  assert.equal(p2.more, null);
  const { admin } = await signIn('9800000001');
  const s = await saveSettings(admin, { domain: 'https://NewDesk.in/' });
  assert.equal(s.domain, 'newdesk.in');
  assert.equal(await platformDomain(), 'newdesk.in');
  assert.equal((await resolveHost('u0x.regidesk.in')).kind, 'moved');
});
