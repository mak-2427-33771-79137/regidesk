import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { bk, bkInsert } from '../lib/unit.js';
import { addDays, istDay, bookingData } from '../lib/booking.js';
import { inviteToStay, myStayInvites, stayPage, askStay } from '../lib/stayinvite.js';
import { clearUnitSettingsCache } from '../lib/settings.js';

after(closeDb);
let k, A, B, co, capt, viewer, piper, otherCo;
const user = async (u, row) => { const [id] = await bkInsert(k, 'bk_users', u, row); return bk(k, 'bk_users', u).where({ id }).first(); };
const tokenOf = async (id) => (await bk(k, 'bk_stay_invites', A).where({ id }).first()).token;
const ask = (extra = {}) => ({ inDay: addDays(istDay(), 5), outDay: addDays(istDay(), 7), outHm: '10:00', guests: 2, special: 'Arriving by road', ...extra });

beforeEach(async () => {
  k = await freshDb();
  clearUnitSettingsCache();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await k('units').where({ id: a }).first();
  B = await k('units').where({ id: b }).first();
  co = await user(A, { rank: 'Col', name: 'R. Singh', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
  capt = await user(A, { rank: 'Capt', name: 'N. Meitei', mobile: '9811111114', role: 'officer' });
  viewer = await user(A, { name: 'Clerk', mobile: '9811111115', role: 'viewer' });
  piper = await user(A, { name: 'Piper', mobile: '9811111116', role: 'pipe' });
  otherCo = await user(B, { rank: 'Col', name: 'Other', mobile: '9811111111', role: 'approver', approver_kind: 'co' });
});

test('make the link: who may, checks, the WhatsApp text', async () => {
  await assert.rejects(inviteToStay(A, viewer, { name: 'Col R K Singh', mobile: '9872011045' }), /cannot book/);
  await assert.rejects(inviteToStay(A, piper, { name: 'Col R K Singh', mobile: '9872011045' }), /cannot book/);
  await assert.rejects(inviteToStay(A, capt, { name: 'Col R K Singh', mobile: '12345' }), /10 digits/);
  await assert.rejects(inviteToStay(A, capt, { name: 'Col R K Singh', mobile: '9872011045', days: 30 }), /1 to 14/);
  const { invite } = await inviteToStay(A, capt, { name: 'Col R K Singh (Retd)', mobile: '98720 11045', hint: 'Around 8–10 Jan' });
  assert.match(invite.wa, /^Jai Hind Col R K Singh \(Retd\),\nCapt N\. Meitei invites you to stay at 21 Sikh Officers' Mess\. Choose your dates for a guest room here:\n/);
  assert.match(invite.wa, new RegExp(`/s/${await tokenOf(invite.id)}$`));
  const mine = await myStayInvites(A, capt);
  assert.equal(mine.invites.length, 1);
  assert.equal((await myStayInvites(A, co)).invites.length, 0, 'only my own');
});

test('the guest asks: a request in Approvals as the inviter’s; once per link; another unit cannot use it', async () => {
  const { invite } = await inviteToStay(A, capt, { name: 'Col R K Singh (Retd)', mobile: '9872011045' });
  const token = await tokenOf(invite.id);
  assert.equal(await stayPage(B, token), null);
  await assert.rejects(askStay(B, token, ask()), /not valid/);
  const p = await stayPage(A, token);
  assert.equal(p.name, 'Col R K Singh (Retd)');
  assert.equal(p.invitedBy, 'Capt N. Meitei');
  assert.equal(p.booking, null);
  await assert.rejects(askStay(A, token, ask({ inDay: addDays(istDay(), -3), outDay: addDays(istDay(), -1) })), /past/);
  await assert.rejects(askStay(A, token, ask({ guests: 40 })), /1 to 20/);
  await askStay(A, token, ask());
  await assert.rejects(askStay(A, token, ask()), /already sent/);
  const pend = (await bookingData(A, co)).pending;
  assert.equal(pend.length, 1);
  assert.equal(pend[0].name, 'Col R K Singh (Retd)');
  assert.equal(pend[0].mobile, '9872011045');
  assert.equal(pend[0].guests, 2);
  assert.equal(pend[0].askedById, capt.id);
  assert.equal(pend[0].askedBy, 'Capt N. Meitei (filled in by the guest)');
  assert.equal(pend[0].inKnown, false);
  assert.equal(pend[0].outKnown, true);
  assert.equal((await bookingData(A, capt)).mine.length, 1, 'shows in the inviter’s My bookings');
  assert.equal((await stayPage(A, token)).booking.status, 'requested');
  assert.equal((await myStayInvites(A, capt)).invites[0].wa, '', 'used: nothing to send again');
  assert.equal((await bookingData(B, otherCo)).pending.length, 0);
});

test('an expired link cannot be used', async () => {
  const { invite } = await inviteToStay(A, capt, { name: 'Dr L Ngangom', mobile: '9862044120', days: 1 });
  const token = await tokenOf(invite.id);
  await assert.rejects(askStay(A, token, ask(), new Date(Date.now() + 2 * 86400e3)), /expired/);
  await bk(k, 'bk_stay_invites', A).where({ id: invite.id }).update({ expires_at: new Date(Date.now() - 1000) });
  assert.equal((await stayPage(A, token)).expired, true);
});
