import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { saveFile, filesDir } from '../lib/files.js';
import { shotsTick } from '../lib/cleanup.js';
import { moneyOut, bandFees } from '../lib/bandpay.js';

process.env.FILES_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rdclean-'));
after(closeDb);
let k, A, B;
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40)]);
const band = async (unit, extra) => {
  const [id] = await bkInsert(k, 'bk_bands', unit, { band: 'jazz', status: 'confirmed', occasion: 'X', start_at: new Date(), end_at: new Date(Date.now() + 3 * 3600e3), created_at: new Date(), category: 'serving', ...extra });
  return id;
};

beforeEach(async () => {
  k = await freshDb();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '9gr', name: '9 GR', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
});

test('screenshots older than 60 days are erased in every unit; newer ones stay', async () => {
  const day = 86400e3;
  const oldA = await saveFile(PNG, 'image/png');
  const oldB = await saveFile(PNG, 'image/png');
  const fresh = await saveFile(PNG, 'image/png');
  const a1 = await band(A, { pay_file: oldA, pay_uploaded_at: new Date(Date.now() - 61 * day), pay_status: 'uploaded', pay_ref: 'U1' });
  const b1 = await band(B, { bal_file: oldB, bal_uploaded_at: new Date(Date.now() - 70 * day), bal_status: 'uploaded' });
  const a2 = await band(A, { pay_file: fresh, pay_uploaded_at: new Date(Date.now() - 10 * day), pay_status: 'uploaded' });
  assert.equal(await shotsTick(), 2);
  assert.ok(!fs.existsSync(path.join(filesDir(), oldA)));
  assert.ok(!fs.existsSync(path.join(filesDir(), oldB)));
  assert.ok(fs.existsSync(path.join(filesDir(), fresh)));
  const r = await bk(k, 'bk_bands', A).where({ id: a1 }).first();
  assert.equal(r.pay_file, null);
  assert.equal(!!r.pay_file_gone, true);
  assert.equal(!!(await bk(k, 'bk_bands', B).where({ id: b1 }).first()).bal_file_gone, true);
  assert.ok((await bk(k, 'bk_bands', A).where({ id: a2 }).first()).pay_file);
  const m = moneyOut(r, await bandFees(A), { role: 'pri' });
  assert.deepEqual([m.shots.advance.gone, m.shots.advance.ref], [true, 'U1']);
  assert.equal(await shotsTick(), 0, 'nothing left to erase');
});
