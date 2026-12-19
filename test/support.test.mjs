import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { setPlatformSetting } from '../lib/platform.js';
import {
  inHours, hoursText, liveOpen, supportSettings, saveSupportSettings, clearSupportRate,
  helpState, helpStart, helpSend, helpThread, helpSolved,
  supportList, supportGet, supportReply, supportAssign, supportToTicket, supportSolve, supportOnline, supportCounts,
} from '../lib/support.js';

after(closeDb);
let k, A, B, maj, capt, otherMaj, mak, rohan;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const ALWAYS = { from: '00:00', to: '23:59', days: [0, 1, 2, 3, 4, 5, 6] };

beforeEach(async () => {
  k = await freshDb();
  clearSupportRate();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  maj = await user(A, { rank: 'Maj', name: 'K. Sharma', mobile: '9811111112', role: 'approver', approver_kind: 'super' });
  capt = await user(A, { rank: 'Capt', name: 'N. Meitei', mobile: '9811111114', role: 'officer' });
  otherMaj = await user(B, { rank: 'Maj', name: 'Other', mobile: '9811111112', role: 'officer' });
  const [m] = await k('platform_admins').insert({ name: 'Mak', mobile: '9800000001' });
  const [r] = await k('platform_admins').insert({ name: 'Rohan Singh', mobile: '9800000002' });
  mak = await k('platform_admins').where({ id: m }).first();
  rohan = await k('platform_admins').where({ id: r }).first();
});

test('working hours are IST, and the hours read plainly', () => {
  const s = { from: '09:00', to: '19:00', days: [1, 2, 3, 4, 5, 6] };
  assert.equal(inHours(s, new Date('2026-12-21T03:30:00Z')), true, 'Mon 9:00 am IST');
  assert.equal(inHours(s, new Date('2026-12-21T03:29:00Z')), false, 'Mon 8:59 am IST');
  assert.equal(inHours(s, new Date('2026-12-21T13:30:00Z')), false, 'Mon 7:00 pm IST');
  assert.equal(inHours(s, new Date('2026-12-20T06:00:00Z')), false, 'Sunday');
  assert.equal(hoursText(s), 'Mon–Sat, 9 am – 7 pm IST');
  assert.equal(hoursText({ from: '10:30', to: '17:00', days: [1, 3] }), 'Mon, Wed, 10:30 am – 5 pm IST');
});

test('settings: checked before they are saved', async () => {
  await assert.rejects(saveSupportSettings(mak, { from: '9', to: '19:00' }), /HH:MM/);
  await assert.rejects(saveSupportSettings(mak, { from: '19:00', to: '09:00' }), /after the opening/);
  await assert.rejects(saveSupportSettings(mak, { days: [] }), /at least one/);
  await assert.rejects(saveSupportSettings(mak, { ticketHours: 0 }), /1 to 72/);
  const r = await saveSupportSettings(mak, { from: '10:00', to: '18:00', days: [5, 1, 1, 9], chatOn: false });
  assert.deepEqual(r.days, [1, 5]);
  assert.equal(r.chatOn, false);
  assert.equal((await supportSettings()).from, '10:00');
});

test('nobody online: a question becomes a ticket, with the offline message', async () => {
  await setPlatformSetting('support', JSON.stringify(ALWAYS));
  assert.equal(await liveOpen(), false);
  await assert.rejects(helpStart(A, maj, { body: '   ' }), /Write your question/);
  const r = await helpStart(A, maj, { body: 'November mess bill shows the wrong rate\nfor two officers', page: 'Mess bills' });
  assert.equal(r.thread.channel, 'ticket');
  assert.equal(r.thread.ref, `R-${1000 + r.thread.id}`);
  assert.equal(r.thread.subject, 'November mess bill shows the wrong rate');
  assert.equal(r.msgs.length, 2);
  assert.equal(r.msgs[1].who, 'system');
  assert.match(r.msgs[1].body, /offline right now.*R-10/);
  const st = await helpState(A, maj);
  assert.equal(st.threads.length, 1);
  assert.equal(st.unread, 0, 'the offline message does not count as unread');
});

test('someone online in hours: a live chat; Away or chat off turns it back to tickets', async () => {
  await setPlatformSetting('support', JSON.stringify(ALWAYS));
  await supportOnline(rohan, { online: true });
  assert.equal(await liveOpen(), true);
  const r = await helpStart(A, maj, { body: 'How do I move a booking?' });
  assert.equal(r.thread.channel, 'chat');
  assert.equal(r.thread.ref, null);
  assert.equal(await liveOpen(new Date(Date.now() + 3 * 60e3)), false, 'not seen for 3 minutes: not online');
  await supportOnline(rohan, { online: false });
  assert.equal(await liveOpen(), false);
  await supportOnline(rohan, { online: true });
  await saveSupportSettings(mak, { chatOn: false });
  assert.equal(await liveOpen(), false);
});

test('a person sees only their own questions, never another unit’s', async () => {
  const r = await helpStart(A, maj, { body: 'Question from Maj' });
  await assert.rejects(helpThread(A, capt, { id: r.thread.id }), /not found/);
  await assert.rejects(helpThread(B, otherMaj, { id: r.thread.id }), /not found/);
  await assert.rejects(helpSend(B, otherMaj, { id: r.thread.id, body: 'hi' }), /not found/);
  assert.equal((await helpState(A, capt)).threads.length, 0);
  assert.equal((await helpState(B, otherMaj)).threads.length, 0);
});

test('team: inbox, reply, private note, unread both ways, ticket, solved and reopened', async () => {
  await setPlatformSetting('support', JSON.stringify(ALWAYS));
  await supportOnline(rohan, { online: true });
  const { thread } = await helpStart(A, maj, { body: 'Room 3 AC is not working, move Col Rao', page: 'Calendar' });
  let list = await supportList(rohan, { filter: 'needs' });
  assert.equal(list.threads.length, 1);
  assert.equal(list.threads[0].unit, '21 Sikh');
  assert.equal(list.threads[0].unread, true);
  assert.deepEqual(list.counts, { needs: 1, chats: 1, tickets: 0, waiting: 0 });

  let g = await supportGet(rohan, { id: thread.id });
  assert.equal(g.thread.name, 'Maj K. Sharma');
  assert.equal(g.thread.role, 'Super Admin');
  assert.equal(g.thread.page, 'Calendar');
  assert.equal(g.unit.name, '21 Sikh');
  assert.equal((await supportList(rohan, { filter: 'needs' })).threads[0].unread, false, 'read once opened');

  await supportReply(rohan, { id: thread.id, body: 'Check with the unit first', note: true });
  g = await supportReply(rohan, { id: thread.id, body: 'Which dates?' });
  assert.equal(g.thread.status, 'pending');
  assert.equal(g.thread.assignee, rohan.id, 'the first to reply takes it');
  assert.deepEqual(await supportCounts(), { needs: 0, chats: 1, tickets: 0, waiting: 1 });

  let st = await helpState(A, maj);
  assert.equal(st.unread, 1);
  const seen = await helpThread(A, maj, { id: thread.id });
  assert.deepEqual(seen.msgs.map((m) => m.who), ['unit', 'team'], 'private notes are never shown to the unit');
  assert.equal(seen.msgs[1].author, 'Rohan');
  assert.equal((await helpState(A, maj)).unread, 0);

  await helpSend(A, maj, { id: thread.id, body: '22 to 24 Dec' });
  assert.equal((await supportGet(rohan, { id: thread.id })).thread.status, 'open');

  g = await supportToTicket(rohan, { id: thread.id });
  assert.equal(g.thread.channel, 'ticket');
  assert.equal(g.thread.ref, `R-${1000 + thread.id}`);
  g = await supportAssign(mak, { id: thread.id, to: mak.id });
  assert.equal(g.thread.assignee, mak.id);
  await assert.rejects(supportAssign(mak, { id: thread.id, to: 999 }), /Choose someone/);
  assert.equal((await supportList(mak, { filter: 'mine' })).threads.length, 1);

  g = await supportSolve(mak, { id: thread.id });
  assert.equal(g.thread.status, 'solved');
  assert.equal((await supportList(mak, { filter: 'solved' })).threads.length, 1);
  st = await helpSolved(A, maj, { id: thread.id, rating: 5 });
  assert.equal(st.thread.rated, true);
  await helpSend(A, maj, { id: thread.id, body: 'It broke again' });
  assert.equal((await supportGet(mak, { id: thread.id })).thread.status, 'open', 'writing again opens it');
});

test('a flood of messages is stopped', async () => {
  const { thread } = await helpStart(A, capt, { body: 'one' });
  for (let i = 0; i < 29; i++) await helpSend(A, capt, { id: thread.id, body: `m${i}` });
  await assert.rejects(helpSend(A, capt, { id: thread.id, body: 'too many' }), /Too many messages/);
});
