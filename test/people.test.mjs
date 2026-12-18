import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { setUnitSetting } from '../lib/settings.js';
import { people, savePerson, removePerson, approvePerson, requestAccess } from '../lib/people.js';
import { startSession, userFromToken } from '../lib/signin.js';

after(closeDb);
let k, A, B, sup, co, adj, officer;
const unit = async (id) => k('units').where({ id }).first();
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };

beforeEach(async () => {
  k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await unit(a); B = await unit(b);
  sup = await user(A, { name: 'Super', mobile: '9800000001', role: 'approver', approver_kind: 'super' });
  co = await user(A, { rank: 'Col', name: 'CO', mobile: '9800000002', role: 'approver', approver_kind: 'co' });
  adj = await user(A, { rank: 'Maj', name: 'Adjt', mobile: '9800000003', role: 'approver', approver_kind: 'other' });
  officer = await user(A, { rank: 'Capt', name: 'Sharma', mobile: '9800000004', role: 'officer' });
});

test('the CO adds officers; only the Super Admin makes or changes a CO, 2IC or Super Admin', async () => {
  await assert.rejects(savePerson(A, adj, { name: 'X', mobile: '9811111111', role: 'officer' }), /Only the CO/);
  const { id } = await savePerson(A, co, { rank: 'Lt', name: 'New', mobile: '+91 98111 11111', role: 'officer' });
  assert.equal((await bk(k, 'bk_users', A).where({ id }).first()).mobile, '9811111111');
  await assert.rejects(savePerson(A, co, { id, name: 'New', mobile: '9811111111', role: 'approver', kind: '2ic' }), /Only the Super Admin/);
  await assert.rejects(savePerson(A, co, { id: co.id, name: 'CO', mobile: '9800000002', role: 'officer' }), /Only the Super Admin/);
  await savePerson(A, sup, { id, name: 'New', mobile: '9811111111', role: 'approver', kind: '2ic' });
  await assert.rejects(savePerson(A, co, { name: 'Dup', mobile: '9800000004', role: 'officer' }), /already has this mobile/);
  await savePerson(B, (await user(B, { name: 'S', mobile: '9800000001', role: 'approver', approver_kind: 'super' })), { name: 'Same mobile, other unit', mobile: '9800000004', role: 'officer' });
  await assert.rejects(savePerson(A, sup, { id: sup.id, name: 'Super', mobile: '9800000001', role: 'officer' }), /at least one Super Admin/);
});

test('removing someone signs them out at once; nobody removes themselves', async () => {
  const token = await startSession(A, officer);
  assert.ok(await userFromToken(A, token));
  await assert.rejects(removePerson(A, co, { id: co.id }), /yourself/);
  await assert.rejects(removePerson(A, co, { id: sup.id }), /Only the Super Admin/);
  await removePerson(A, co, { id: officer.id });
  assert.equal(await userFromToken(A, token), null);
  assert.equal((await people(A, co)).people.some((p) => p.id === officer.id), false);
  await assert.rejects(removePerson(B, co, { id: adj.id }), /not found/);
});

test('asking for access from the sign-in page, then approval', async () => {
  assert.deepEqual(await requestAccess(A, { mobile: '9822222222', rank: 'Lt', name: 'Asker' }), { state: 'pending' });
  assert.deepEqual(await requestAccess(A, { mobile: '9800000004', name: 'Sharma' }), { state: 'active' });
  const p = (await people(A, co)).people.find((x) => x.status === 'pending');
  assert.equal(p.name, 'Asker');
  await assert.rejects(people(A, officer), /Only the CO/);
  await approvePerson(A, co, { id: p.id, role: 'approver' }); // asked for too much: becomes an officer
  const row = await bk(k, 'bk_users', A).where({ id: p.id }).first();
  assert.equal(row.status, 'active'); assert.equal(row.role, 'officer');
  await assert.rejects(approvePerson(A, co, { id: p.id }), /already been dealt with/);
  // refused stays refused, and the answer does not say so
  await requestAccess(A, { mobile: '9833333333', name: 'Pest' });
  const pest = (await people(A, co)).people.find((x) => x.name === 'Pest');
  await removePerson(A, co, { id: pest.id });
  assert.deepEqual(await requestAccess(A, { mobile: '9833333333', name: 'Pest' }), { state: 'pending' });
  assert.equal((await bk(k, 'bk_users', A).where({ id: pest.id }).first()).status, 'refused');
  await setUnitSetting(A, 'access_mode', 'closed');
  await assert.rejects(requestAccess(A, { mobile: '9844444444', name: 'Late' }), /adds people itself/);
});
