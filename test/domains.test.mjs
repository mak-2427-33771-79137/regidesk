import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert, resolveHost, unitUrl, clearHostCache } from '../lib/unit.js';
import { setPlatformSetting } from '../lib/platform.js';
import { setDomainChecks, unitDomains, addDomain, checkDomain, makePrimary, removeDomain, domainsToConnect, adminRemoveDomain } from '../lib/domains.js';

after(closeDb);
let k, A, B, sup, co, supB, txt, serves;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };

beforeEach(async () => {
  k = await freshDb();
  await setPlatformSetting('domain', 'regidesk.in');
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '9gr', name: '9 GR', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  sup = await user(A, { rank: 'Maj', name: 'Super', mobile: '9877777777', role: 'approver', approver_kind: 'super' });
  co = await user(A, { rank: 'Col', name: 'CO', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  supB = await user(B, { rank: 'Maj', name: 'SuperB', mobile: '9877777778', role: 'approver', approver_kind: 'super' });
  txt = {}; serves = {};
  setDomainChecks({ txt: async (name) => txt[name] || [], probe: async (host) => serves[host] || null });
});

test('add: only the Super Admin, a real address, not the platform’s, not another unit’s, at most 3', async () => {
  await assert.rejects(addDomain(A, co, { host: 'booking.21sikh.in' }), /Only the Super Admin/);
  await assert.rejects(addDomain(A, sup, { host: 'not a domain' }), /web address like/);
  await assert.rejects(addDomain(A, sup, { host: 'x.regidesk.in' }), /given by the platform/);
  await assert.rejects(addDomain(A, sup, { host: 'regidesk.in' }), /given by the platform/);
  const d = await addDomain(A, sup, { host: 'https://Booking.21Sikh.in/' });
  assert.equal(d.sub, '21sikh.regidesk.in');
  assert.equal(d.domains[0].host, 'booking.21sikh.in');
  assert.deepEqual(d.domains[0].records.map((r) => [r.type, r.name]), [['CNAME', 'booking.21sikh.in'], ['TXT', '_regidesk.booking.21sikh.in']]);
  assert.equal(d.domains[0].records[0].value, '21sikh.regidesk.in');
  await assert.rejects(addDomain(B, supB, { host: 'booking.21sikh.in' }), /Another unit/);
  await addDomain(A, sup, { host: 'a.21sikh.in' });
  await addDomain(A, sup, { host: 'b.21sikh.in' });
  await assert.rejects(addDomain(A, sup, { host: 'c.21sikh.in' }), /up to 3/);
  assert.equal((await unitDomains(B, supB)).domains.length, 0, 'the other unit sees none of them');
});

test('verify by TXT, then it opens the unit; main only once https answers for this unit', async () => {
  const { domains: [d] } = await addDomain(A, sup, { host: 'booking.21sikh.in' });
  assert.equal((await resolveHost('booking.21sikh.in')).kind, 'none', 'not before it is verified');
  await assert.rejects(checkDomain(A, sup, { id: d.id }), /not there yet/);
  await assert.rejects(checkDomain(B, supB, { id: d.id }), /not there any more/, 'another unit cannot touch it');
  txt['_regidesk.booking.21sikh.in'] = [d.records[1].value];
  const r = await checkDomain(A, sup, { id: d.id });
  assert.equal(r.domains[0].state, 'verified');
  const place = await resolveHost('booking.21sikh.in');
  assert.equal(place.kind, 'unit');
  assert.equal(place.unit.slug, '21sikh');
  assert.deepEqual((await domainsToConnect()).map((x) => x.host), ['booking.21sikh.in']);
  // not connected on the hosting yet
  await assert.rejects(makePrimary(A, sup, { id: d.id }), /does not open your unit yet/);
  serves['booking.21sikh.in'] = '9gr';
  await assert.rejects(makePrimary(A, sup, { id: d.id }), /does not open your unit yet/);
  assert.equal(await unitUrl(A), 'https://21sikh.regidesk.in');
  serves['booking.21sikh.in'] = '21sikh';
  assert.equal((await makePrimary(A, sup, { id: d.id })).domains[0].state, 'main');
  assert.equal(await unitUrl(A), 'https://booking.21sikh.in');
  assert.equal((await domainsToConnect()).length, 0);
  // removed: links go back to the sub-address, and the address no longer opens the unit
  await removeDomain(A, sup, { id: d.id });
  clearHostCache();
  assert.equal(await unitUrl(A), 'https://21sikh.regidesk.in');
  assert.equal((await resolveHost('booking.21sikh.in')).kind, 'none');
});

test('platform admin removes an address', async () => {
  const { domains: [d] } = await addDomain(A, sup, { host: 'booking.21sikh.in' });
  await assert.rejects(adminRemoveDomain(B.id, d.id), /not there any more/);
  await adminRemoveDomain(A.id, d.id);
  assert.equal((await unitDomains(A, sup)).domains.length, 0);
});
