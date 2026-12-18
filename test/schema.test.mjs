import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { migrate } from '../lib/db.js';
import { migrations } from '../lib/schema.js';

after(closeDb);

test('all migrations run on an empty database and create the platform tables', async () => {
  const k = await freshDb();
  for (const t of ['platform_settings', 'units', 'unit_domains', 'unit_settings', 'platform_admins', 'unit_signups']) {
    assert.ok(await k.schema.hasTable(t), t + ' exists');
  }
  const done = await k('rd_migrations').pluck('name');
  assert.deepEqual(done.sort(), Object.keys(migrations).sort());
});

test('running the migrations again changes nothing', async () => {
  const k = await freshDb();
  const [, ran] = await migrate(k);
  assert.equal(ran.length, 0);
  for (const name of Object.keys(migrations)) await migrations[name].up(k); // each one is safe to repeat
});

test('a slug and a host can each belong to only one unit', async () => {
  const k = await freshDb();
  await k('units').insert({ slug: '21sikh', name: '21 Sikh' });
  await assert.rejects(k('units').insert({ slug: '21sikh', name: 'Another' }));
  const [id] = await k('units').insert({ slug: '3para', name: '3 Para' });
  await k('unit_domains').insert({ unit_id: id, host: 'book.3para.in' });
  await assert.rejects(k('unit_domains').insert({ unit_id: id, host: 'book.3para.in' }));
});

test('a DATABASE_URL on localhost connects over 127.0.0.1, and odd characters in the password survive', async () => {
  const { connectionFromEnv } = await import('../lib/db.js');
  const c = connectionFromEnv({ DATABASE_URL: 'mysql://u123_rd:p%40ss%2Fw0rd@localhost:3306/u123_regidesk' });
  assert.equal(c.host, '127.0.0.1');
  assert.equal(c.user, 'u123_rd');
  assert.equal(c.password, 'p@ss/w0rd');
  assert.equal(c.database, 'u123_regidesk');
  assert.equal(connectionFromEnv({ DB_HOST: 'localhost', DB_NAME: 'x' }).host, '127.0.0.1');
});
