import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'node:zlib';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { saveRoom, fromIst } from '../lib/booking.js';
import { saveMessRates, saveGuestBill } from '../lib/messbill.js';
import { generateOfficerBills, monthOfficers, saveOfficerBill } from '../lib/messofficer.js';
import { monthWorkbook, officerWorkbook, guestWorkbook } from '../lib/messexport.js';
import { workbook } from '../lib/xlsx.js';
import { clearUnitSettingsCache } from '../lib/settings.js';

after(closeDb);
let k, A, co, maj, capt, mess;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };

/** The files in a zip, read back by walking its local headers and inflating each. */
function unzip(buf) {
  const out = {};
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const size = buf.readUInt32LE(p + 18);
    const raw = buf.readUInt32LE(p + 22);
    const crc = buf.readUInt32LE(p + 14);
    const n = buf.readUInt16LE(p + 26);
    const name = buf.subarray(p + 30, p + 30 + n).toString();
    const data = zlib.inflateRawSync(buf.subarray(p + 30 + n, p + 30 + n + size));
    assert.equal(data.length, raw, `${name} size`);
    assert.equal(zlib.crc32(data), crc, `${name} CRC`);
    out[name] = data.toString();
    p += 30 + n + size;
  }
  assert.equal(buf.readUInt32LE(buf.length - 22), 0x06054b50, 'the zip ends with its directory');
  return out;
}

beforeEach(async () => {
  k = await freshDb();
  clearUnitSettingsCache();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  A = await k('units').where({ id: a }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  maj = await user(A, { rank: 'Maj', name: 'K. Sharma & Sons <x>', mobile: '9811111112', role: 'officer' });
  capt = await user(A, { rank: 'Capt', name: 'N. Meitei', mobile: '9811111114', role: 'officer' });
  mess = await user(A, { name: 'Mess Hav', mobile: '9811111113', role: 'mess' });
  await saveMessRates(A, co, { daily: 180, subs: [{ name: 'Mess subscription', amount: 800 }], dinner: 260, breakfast: 120 });
});

test('the writer: a real .xlsx zip, text escaped, numbers as numbers, sheet names cleaned', () => {
  const buf = workbook([{ name: 'A/B?', rows: [{ cells: ['Name', 'Amount'], bold: true }, ['Tom & "Jerry" <b>', { v: 1234, money: true }], [null, 5]], widths: [20, 10], freeze: 1 }, { name: 'a/b?', rows: [['x']] }]);
  const f = unzip(buf);
  assert.ok(f['[Content_Types].xml'].includes('sheet2.xml'));
  assert.match(f['xl/workbook.xml'], /name="A B"/);
  assert.match(f['xl/workbook.xml'], /name="a b \(2\)"/, 'two sheets never share a name');
  const s = f['xl/worksheets/sheet1.xml'];
  assert.ok(s.includes('Tom &amp; &quot;Jerry&quot; &lt;b&gt;'));
  assert.match(s, /<c r="B2" s="2"><v>1234<\/v><\/c>/);
  assert.match(s, /<c r="B3"><v>5<\/v><\/c>/);
  assert.match(s, /state="frozen"/);
});

test('month, officer and guest workbooks; who may download', async () => {
  await generateOfficerBills(A, mess, { month: '2026-11' });
  const bills = (await monthOfficers(A, mess, { month: '2026-11' })).bills;
  const sharma = bills.find((b) => b.userId === maj.id);
  await saveOfficerBill(A, mess, { id: sharma.id, away: ['2026-11-24'], extras: [{ name: 'Bar chits', amount: 2140 }] });
  await assert.rejects(monthWorkbook(A, maj, '2026-11'), /Only mess staff/);
  const m = await monthWorkbook(A, mess, '2026-11');
  assert.equal(m.name, '21sikh-mess-bills-2026-11.xlsx');
  const f = unzip(m.buf);
  assert.match(f['xl/workbook.xml'], /name="Officers".*name="Officer bill lines".*name="Guests"/);
  const off = f['xl/worksheets/sheet1.xml'];
  assert.ok(off.includes('Maj K. Sharma &amp; Sons &lt;x&gt;'), 'names are escaped');
  assert.ok(off.includes(`<v>${29 * 180 + 800 + 2140}</v>`), 'the total is a number');
  assert.ok(f['xl/worksheets/sheet2.xml'].includes('Bar chits'));
  // one officer's bill: theirs once sent, never a draft, never someone else's
  await assert.rejects(officerWorkbook(A, maj, sharma.id), /not found/);
  await saveOfficerBill(A, mess, { id: sharma.id, status: 'sent' });
  const o = await officerWorkbook(A, maj, sharma.id);
  assert.match(o.name, /^21sikh-mess-bill-2026-11-Maj-K\.-Sharma-Sons-x\.xlsx$/);
  assert.ok(unzip(o.buf)['xl/worksheets/sheet1.xml'].includes('24 Nov'));
  await assert.rejects(officerWorkbook(A, capt, sharma.id), /not found/);
  // a guest's bill
  const { id: room } = await saveRoom(A, co, { name: 'Room 1' });
  const [g] = await bkInsert(k, 'bk_bookings', A, { room_id: room, kind: 'guest', status: 'confirmed', guest_name: 'Rao', start_at: fromIst('2026-11-10', '18:00'), end_at: fromIst('2026-11-12', '09:30'), created_at: new Date() });
  await saveGuestBill(A, mess, { id: g, status: 'paid', mode: 'cash' });
  await assert.rejects(guestWorkbook(A, maj, g), /Only mess staff/);
  const gw = unzip((await guestWorkbook(A, mess, g)).buf)['xl/worksheets/sheet1.xml'];
  assert.ok(gw.includes('Paid by Cash'));
  assert.ok(unzip((await monthWorkbook(A, co, '2026-11')).buf)['xl/worksheets/sheet3.xml'].includes('Rao'));
});
