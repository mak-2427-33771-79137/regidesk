import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { platformDomain, setPlatformDomain, normalizeHost, slugProblem, clearPlatformCache } from '../lib/platform.js';
import { resolveHost, unitUrl, clearHostCache, bk, bkInsert } from '../lib/unit.js';

after(closeDb);
let k;
beforeEach(async () => { delete process.env.PLATFORM_DOMAIN; k = await freshDb(); });
const fresh = () => { clearPlatformCache(); clearHostCache(); };

test('host names are cleaned up and bad ones refused', () => {
  assert.equal(normalizeHost('HTTPS://21Sikh.RegiDesk.in:443/booking'), '21sikh.regidesk.in');
  assert.equal(normalizeHost('regidesk.in.'), 'regidesk.in');
  assert.equal(normalizeHost('localhost'), '');
  assert.equal(normalizeHost('bad_host.in'), '');
  assert.equal(normalizeHost(''), '');
});

test('slugs follow the rules', () => {
  assert.equal(slugProblem('21sikh'), null);
  assert.equal(slugProblem('4-gren'), null);
  assert.ok(slugProblem('ab'));
  assert.ok(slugProblem('21 Sikh'));
  assert.ok(slugProblem('-sikh'));
  assert.ok(slugProblem('www'));
});

test('no platform domain until one is set; PLATFORM_DOMAIN fills it once', async () => {
  assert.equal(await platformDomain(), null);
  process.env.PLATFORM_DOMAIN = 'RegiDesk.in';
  fresh();
  assert.equal(await platformDomain(), 'regidesk.in');
  process.env.PLATFORM_DOMAIN = 'other.in'; // the saved setting wins over the environment after the first start
  fresh();
  assert.equal(await platformDomain(), 'regidesk.in');
});

test('units are found by sub-address and by verified own domain only', async () => {
  await setPlatformDomain('regidesk.in', 'test');
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  await k('unit_domains').insert([{ unit_id: b, host: 'book.3para.in', verified_at: new Date(), is_primary: true }, { unit_id: a, host: 'book.21sikh.in' }]);
  fresh();
  assert.equal((await resolveHost('21sikh.regidesk.in')).unit.id, a);
  assert.equal((await resolveHost('book.3para.in')).unit.id, b);
  assert.equal((await resolveHost('book.21sikh.in')).kind, 'none', 'an unverified domain does nothing');
  assert.equal((await resolveHost('regidesk.in')).kind, 'platform');
  assert.equal((await resolveHost('www.regidesk.in')).kind, 'platform');
  assert.equal((await resolveHost('nobody.regidesk.in')).kind, 'none');
  assert.equal((await resolveHost('a.b.regidesk.in')).kind, 'none');
  assert.equal(await unitUrl({ id: a, slug: '21sikh' }), 'https://21sikh.regidesk.in');
  assert.equal(await unitUrl({ id: b, slug: '3para' }), 'https://book.3para.in');
});

test('changing the platform domain moves every unit, and old links forward', async () => {
  await setPlatformDomain('regidesk.in', 'test');
  await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  await setPlatformDomain('newname.in', 'test');
  fresh();
  assert.equal((await resolveHost('21sikh.newname.in')).kind, 'unit');
  assert.deepEqual(await resolveHost('21sikh.regidesk.in'), { kind: 'moved', to: '21sikh.newname.in' });
  assert.deepEqual(await resolveHost('regidesk.in'), { kind: 'moved', to: 'newname.in' });
  await assert.rejects(setPlatformDomain('not a domain', 'test'));
});

test('bk() limits every query to one unit, and bkInsert() always sets the unit', async () => {
  await k.schema.createTable('bk_demo', (t) => { t.increments('id'); t.integer('unit_id').notNullable(); t.string('name'); });
  try {
    await bkInsert(k, 'bk_demo', 1, [{ name: 'Suite 1' }, { name: 'Suite 2' }]);
    await bkInsert(k, 'bk_demo', { id: 2 }, { name: 'Suite 1' });
    assert.deepEqual(await bk(k, 'bk_demo', 2).pluck('name'), ['Suite 1']);
    assert.equal((await bk(k, 'bk_demo', 1)).length, 2);
    assert.equal((await bk(k, 'bk_demo as d', 1).where('d.name', 'Suite 2')).length, 1);
    assert.throws(() => bk(k, 'bk_demo', null));
    assert.throws(() => bkInsert(k, 'bk_demo', 1, { name: 'x', unit_id: 2 }));
  } finally {
    await k.schema.dropTableIfExists('bk_demo');
  }
});
