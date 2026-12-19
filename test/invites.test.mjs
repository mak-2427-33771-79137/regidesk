import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { addDays, istDay, bookingData } from '../lib/booking.js';
import {
  inviteList, inviteGet, saveInvite, cancelInvite, addInvitees, copyInvitees, removeInvitee, markSent, markReply,
  invitePage, replyInvite, parseGuestLines, repliesOpen, dayText, hmText,
} from '../lib/invites.js';
import { clearUnitSettingsCache } from '../lib/settings.js';

after(closeDb);
let k, A, B, co, maj, capt, mess, viewer, otherCo;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const fn = addDays(istDay(), 20); // the function: 20 days from today
const replyBy = addDays(istDay(), 15);
const make = (u = mess, extra = {}) => saveInvite(A, u, { title: 'Raising Day Dinner', day: fn, hm: '19:30', venue: 'Officers’ Mess lawns', dress: 'Mess kit / Lounge suit', replyBy, offerRoom: true, ...extra });

beforeEach(async () => {
  k = await freshDb();
  clearUnitSettingsCache();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  maj = await user(A, { rank: 'Maj', name: 'K. Sharma', mobile: '9811111112', role: 'officer' });
  capt = await user(A, { rank: 'Capt', name: 'N. Meitei', mobile: '9811111114', role: 'officer' });
  mess = await user(A, { name: 'Mess Hav', mobile: '9811111113', role: 'mess' });
  viewer = await user(A, { name: 'Clerk', mobile: '9811111115', role: 'viewer' });
  otherCo = await user(B, { rank: 'Col', name: 'Other', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
});

test('text helpers and pasted lists', () => {
  assert.equal(dayText('2027-01-09'), 'Sat 9 Jan');
  assert.equal(hmText('19:30'), '7:30 pm');
  assert.equal(hmText('00:05'), '12:05 am');
  assert.deepEqual(parseGuestLines('Col R K Singh (Retd), 98720 11045, 2\n\nDr L Ngangom\t+91 98620-44120\nMrs T Devi'), [
    { name: 'Col R K Singh (Retd)', mobile: '9872011045', people: 2 },
    { name: 'Dr L Ngangom', mobile: '9862044120', people: 1 },
    { name: 'Mrs T Devi', mobile: '', people: 1 },
  ]);
});

test('make: organisers only; checks; another unit cannot see it', async () => {
  await assert.rejects(make(maj), /Only the CO, 2IC, Super Admin and mess staff/);
  await assert.rejects(make(viewer), /Only the CO/);
  await assert.rejects(make(mess, { title: 'x' }), /Enter what/);
  await assert.rejects(make(mess, { replyBy: addDays(fn, 1) }), /reply-by date must be on or before/);
  await assert.rejects(make(mess, { day: addDays(istDay(), -2), replyBy: '' }), /already passed/);
  const { id } = await make(co);
  const list = await inviteList(A, mess);
  assert.equal(list.invites.length, 1);
  assert.equal(list.invites[0].when, `${dayText(fn)}, 7:30 pm`);
  assert.equal(list.invites[0].open, true);
  assert.equal((await inviteList(B, otherCo)).invites.length, 0, 'another unit sees none');
  await assert.rejects(inviteGet(B, otherCo, { id }), /not found/);
  await assert.rejects(inviteList(A, viewer), /cannot see/);
  assert.equal((await inviteList(A, maj)).invites.length, 0, 'officers see only invitations open to them');
});

test('guests: add one, many, no double mobile; WhatsApp text and link; officers add and see only their own', async () => {
  const { id } = await make();
  await assert.rejects(addInvitees(A, maj, { inviteId: id, name: 'Someone' }), /Only the CO/);
  await assert.rejects(addInvitees(A, mess, { inviteId: id, name: 'Dr X', mobile: '12345' }), /10 digits/);
  assert.deepEqual(await addInvitees(A, mess, { inviteId: id, name: 'Brig S K Rao (Retd)', mobile: '98140 22311', people: 2 }), { added: 1, skipped: 0 });
  assert.deepEqual(await addInvitees(A, mess, { inviteId: id, lines: 'Again Rao, 9814022311\nMrs T Devi' }), { added: 1, skipped: 1 });
  await assert.rejects(addInvitees(A, mess, { inviteId: id, lines: 'Ok Name, 9814022399\nX' }), /line 2/);
  await saveInvite(A, mess, { id, title: 'Raising Day Dinner', day: fn, hm: '19:30', venue: 'Officers’ Mess lawns', replyBy, offerRoom: true, officersAdd: true });
  await addInvitees(A, maj, { inviteId: id, name: 'Lt Col M Haokip', mobile: '7005298213' });
  const all = await inviteGet(A, mess, { id });
  assert.equal(all.guests.length, 3);
  const rao = all.guests.find((g) => g.name.startsWith('Brig'));
  assert.match(rao.wa, /^Jai Hind Brig S K Rao \(Retd\),\nYou are invited by 21 Sikh\.\n\*Raising Day Dinner\*\n/);
  assert.match(rao.wa, new RegExp(`/i/${rao.token}$`));
  assert.equal(all.guests.find((g) => g.name === 'Mrs T Devi').wa, '', 'no mobile: no WhatsApp');
  assert.equal(all.invite.counts.notSent, 2);
  assert.equal(all.invite.counts.waiting, 1, 'a guest with no mobile is waiting for a reply by hand');
  const mine = await inviteGet(A, maj, { id });
  assert.deepEqual(mine.guests.map((g) => g.name), ['Lt Col M Haokip']);
  assert.equal((await inviteList(A, maj)).invites[0].counts.guests, 1);
  await assert.rejects(removeInvitee(A, capt, { id: rao.id }), /not found/);
  await assert.rejects(markSent(A, maj, { id: rao.id }), /not found/);
  await markSent(A, mess, { id: rao.id });
  const after1 = await inviteGet(A, mess, { id });
  assert.equal(after1.invite.counts.notSent, 1);
  assert.equal(after1.guests.find((g) => g.id === rao.id).sentBy, 'Mess Hav');
});

test('copy a guest list; cancel', async () => {
  const { id } = await make();
  await addInvitees(A, mess, { inviteId: id, lines: 'Brig Rao, 9814022311, 2\nDr Ngangom, 9862044120' });
  const { id: id2 } = await make(mess, { title: 'Republic Day Lunch' });
  assert.deepEqual(await copyInvitees(A, mess, { inviteId: id2, fromId: id }), { added: 2, skipped: 0 });
  assert.equal((await inviteGet(A, mess, { id: id2 })).guests.find((g) => g.name === 'Brig Rao').people, 2);
  await cancelInvite(A, co, { id: id2 });
  await assert.rejects(addInvitees(A, mess, { inviteId: id2, name: 'Late' }), /cancelled/);
  const token = (await inviteGet(A, mess, { id: id2 })).guests[0].token;
  assert.equal((await invitePage(A, token)).cancelled, true);
  await assert.rejects(replyInvite(A, token, { reply: 'yes' }), /cancelled/);
});

test('the guest replies on the link; room ask goes to Approvals and follows the reply', async () => {
  const { id } = await make();
  await addInvitees(A, mess, { inviteId: id, name: 'Brig S K Rao (Retd)', mobile: '9814022311', people: 2 });
  const g = (await inviteGet(A, mess, { id })).guests[0];
  assert.equal(await invitePage(A, 'nope'), null);
  assert.equal(await invitePage(B, g.token), null, 'the link only works at its own unit');
  let p = await invitePage(A, g.token);
  assert.equal(p.name, 'Brig S K Rao (Retd)');
  assert.equal(p.open, true);
  assert.equal(p.reply, '');
  await assert.rejects(replyInvite(A, g.token, { reply: 'yes', coming: 3 }), /1 to 2/);
  await assert.rejects(replyInvite(A, g.token, { reply: 'yes', coming: 2, room: { inDay: addDays(fn, 1), outDay: addDays(fn, 3) } }), /around the function/);
  await replyInvite(A, g.token, { reply: 'yes', coming: 2, note: 'Arriving by road', room: { inDay: addDays(fn, -1), outDay: addDays(fn, 1) } });
  p = await invitePage(A, g.token);
  assert.equal(p.reply, 'yes');
  assert.equal(p.room.status, 'requested');
  const pend = (await bookingData(A, co)).pending;
  assert.equal(pend.length, 1);
  assert.equal(pend[0].name, 'Brig S K Rao (Retd)');
  assert.equal(pend[0].guests, 2);
  assert.match(pend[0].askedBy, /guest of Raising Day Dinner, invited by Mess Hav/);
  const c = (await inviteGet(A, mess, { id })).invite.counts;
  assert.deepEqual([c.yes, c.people, c.rooms], [1, 2, 1]);
  // new dates change the waiting request; still one request
  await replyInvite(A, g.token, { reply: 'yes', coming: 2, room: { inDay: addDays(fn, -2), outDay: addDays(fn, 1) } });
  const again = (await bookingData(A, co)).pending;
  assert.equal(again.length, 1);
  assert.equal(again[0].startDay, addDays(fn, -2));
  // not coming: the waiting request is withdrawn
  await replyInvite(A, g.token, { reply: 'no' });
  assert.equal((await bookingData(A, co)).pending.length, 0);
  p = await invitePage(A, g.token);
  assert.equal(p.reply, 'no');
  assert.equal(p.room.status, 'cancelled');
});

test('replies close after the reply-by day; organisers can still mark a reply', async () => {
  const { id } = await make();
  await addInvitees(A, mess, { inviteId: id, name: 'Mrs T Devi' });
  const g = (await inviteGet(A, mess, { id })).guests[0];
  const inv = await bk(k, 'bk_invites', A).where({ id }).first();
  assert.equal(repliesOpen(inv, new Date(`${replyBy}T23:00:00+05:30`)), true);
  assert.equal(repliesOpen(inv, new Date(`${addDays(replyBy, 1)}T00:30:00+05:30`)), false);
  await assert.rejects(replyInvite(A, g.token, { reply: 'yes' }, new Date(`${addDays(replyBy, 1)}T09:00:00+05:30`)), /closed/);
  await assert.rejects(markReply(A, maj, { id: g.id, reply: 'yes' }), /Only the CO/);
  await markReply(A, mess, { id: g.id, reply: 'yes', coming: 1 });
  const out = (await inviteGet(A, mess, { id })).guests[0];
  assert.equal(out.reply, 'yes');
  assert.equal(out.markedBy, 'Mess Hav');
});
