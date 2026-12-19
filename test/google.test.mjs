import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { freshDb, closeDb } from './helpers.mjs';
import { bkInsert, bk } from '../lib/unit.js';
import { clearPlatformCache, setPlatformSetting } from '../lib/platform.js';
import { userFromToken, userOut } from '../lib/signin.js';
import { checkGoogleToken, googleSignIn, linkGoogle, unlinkGoogle, googleOn, nonceOf, setGoogleKeysForTest, saveGoogleSettings } from '../lib/google.js';

after(closeDb);
const CLIENT = '1234567890-abc123.apps.googleusercontent.com';
const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
const other = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
setGoogleKeysForTest([{ ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }]);

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function idToken(claims = {}, { key = privateKey, kid = 'k1' } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: 'RS256', kid, typ: 'JWT' });
  const body = b64({ iss: 'https://accounts.google.com', aud: CLIENT, sub: '1111', email: 'a.sharma@gmail.com', email_verified: true, iat: now, exp: now + 3600, ...claims });
  const sig = crypto.sign('RSA-SHA256', Buffer.from(`${head}.${body}`), key).toString('base64url');
  return `${head}.${body}.${sig}`;
}

let k, A, B, officer, cookie, nonce;
const unit = async (id) => k('units').where({ id }).first();
beforeEach(async () => {
  delete process.env.GOOGLE_CLIENT_ID;
  k = await freshDb();
  clearPlatformCache();
  await setPlatformSetting('google_client_id', CLIENT);
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  const [b] = await k('units').insert({ slug: '3para', name: '3 Para', status: 'live' });
  A = await unit(a); B = await unit(b);
  const [id] = await bkInsert(k, 'bk_users', A, { rank: 'Capt', name: 'A. Sharma', mobile: '9812345678', role: 'officer' });
  officer = await bk(k, 'bk_users', A).where({ id }).first();
  await bkInsert(k, 'bk_users', A, { name: 'K. Gill', mobile: '9811111111', role: 'approver' });
  cookie = 'one-time-cookie'; nonce = nonceOf(cookie);
});

test('a real Google token passes; a wrong key, audience, issuer, expiry or nonce does not', async () => {
  const ok = await checkGoogleToken(idToken({ nonce }), { nonce });
  assert.equal(ok.sub, '1111');
  assert.equal(ok.email, 'a.sharma@gmail.com');
  const bad = [
    idToken({ nonce }, { key: other.privateKey }),
    idToken({ nonce, aud: 'someone-else.apps.googleusercontent.com' }),
    idToken({ nonce, iss: 'https://evil.example' }),
    idToken({ nonce, exp: Math.floor(Date.now() / 1000) - 600 }),
    idToken({ nonce: nonceOf('another cookie') }),
    idToken({}),
    'not.a.token',
  ];
  for (const t of bad) await assert.rejects(checkGoogleToken(t, { nonce }), /did not work/);
});

test('Google never signs in someone who has not linked it, and gives the reason', async () => {
  await assert.rejects(googleSignIn(A, idToken({ nonce }), cookie), /a\.sharma@gmail\.com is not linked to 21 Sikh yet\. Sign in once with the WhatsApp code/);
});

test('link in My account, then Continue with Google signs in; unlink stops it', async () => {
  const r = await linkGoogle(A, officer, idToken({ nonce }), cookie);
  assert.equal(r.googleEmail, 'a.sharma@gmail.com');
  const { user, token } = await googleSignIn(A, idToken({ nonce }), cookie);
  assert.equal(user.id, officer.id);
  const me = await userFromToken(A, token);
  assert.equal(userOut(me).googleEmail, 'a.sharma@gmail.com');
  await unlinkGoogle(A, officer);
  await assert.rejects(googleSignIn(A, idToken({ nonce }), cookie), /not linked/);
});

test('a token without this phone\'s one-time cookie is refused', async () => {
  await linkGoogle(A, officer, idToken({ nonce }), cookie);
  await assert.rejects(googleSignIn(A, idToken({ nonce }), ''), /did not work/);
  await assert.rejects(googleSignIn(A, idToken({ nonce }), 'someone else\'s cookie'), /did not work/);
});

test('one Google account links to one person per unit, but can be used in another unit', async () => {
  await linkGoogle(A, officer, idToken({ nonce }), cookie);
  const gill = await bk(k, 'bk_users', A).where({ mobile: '9811111111' }).first();
  await assert.rejects(linkGoogle(A, gill, idToken({ nonce }), cookie), /already linked to another person/);
  // not linked in 3 Para: no way in there
  await assert.rejects(googleSignIn(B, idToken({ nonce }), cookie), /not linked to 3 Para/);
  const [bid] = await bkInsert(k, 'bk_users', B, { name: 'A. Sharma', mobile: '9812345678' });
  await linkGoogle(B, await bk(k, 'bk_users', B).where({ id: bid }).first(), idToken({ nonce }), cookie);
  const { user } = await googleSignIn(B, idToken({ nonce }), cookie);
  assert.equal(user.unit_id, B.id);
});

test('a turned-off person or a paused unit cannot sign in with Google', async () => {
  await linkGoogle(A, officer, idToken({ nonce }), cookie);
  await bk(k, 'bk_users', A).where({ id: officer.id }).update({ status: 'removed' });
  await assert.rejects(googleSignIn(A, idToken({ nonce }), cookie), /cannot sign in here/);
  await assert.rejects(googleSignIn({ ...A, status: 'suspended' }, idToken({ nonce }), cookie), /paused/);
});

test('the button needs a Client ID and can be turned off; the env var wins', async () => {
  assert.equal(await googleOn(), true);
  await saveGoogleSettings({ googleOn: false }, 'test');
  assert.equal(await googleOn(), false);
  await assert.rejects(googleSignIn(A, idToken({ nonce }), cookie), /not turned on/);
  await saveGoogleSettings({ googleOn: true, googleClientId: '' }, 'test');
  assert.equal(await googleOn(), false);
  await assert.rejects(saveGoogleSettings({ googleClientId: 'my secret' }, 'test'), /not a Google Client ID/);
  process.env.GOOGLE_CLIENT_ID = CLIENT;
  assert.equal(await googleOn(), true);
  delete process.env.GOOGLE_CLIENT_ID;
});
