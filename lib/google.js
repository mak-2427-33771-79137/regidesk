// Google sign-in, as Forefirst Booking does it: Google is a second way in beside the WhatsApp code and
// never adds anyone. A person signs in once with the code, links Google in My account, and from then on
// "Continue with Google" signs them in. Accounts match per unit by Google's id (bk_users.google_sub).
//
// Google wants every web address listed exactly (no wildcards), so the Google step always runs on the
// platform's own address and hands the signed Google token back to the unit's address:
//   unit /api/auth/google?mode=login  → sets a one-time cookie, sends the phone to
//   <platform>/google?unit=…&back=…&n=sha(cookie) → Google's button (nonce n) → back to
//   unit /login/google#c=<token> → POST /api/auth { action: 'google' } checks the token and the cookie.
// Only https://<platform domain> goes in Google Cloud, and that covers units on their own domains too.
import crypto from 'node:crypto';
import { db } from './db.js';
import { bk } from './unit.js';
import { platformSetting, setPlatformSetting } from './platform.js';
import { startSession, unitOpenFor } from './signin.js';
import { sha, UserError } from './util.js';

export const NONCE_COOKIE = 'rd_g';
const ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const CERTS = 'https://www.googleapis.com/oauth2/v3/certs';

/** The OAuth Client ID (type Web): GOOGLE_CLIENT_ID on the host wins over the Platform admin box. */
export async function googleClientId() {
  const env = String(process.env.GOOGLE_CLIENT_ID || '').trim();
  if (env) return env;
  return (await platformSetting('google_client_id')) || null;
}

/** Whether units show "Continue with Google": a Client ID is set and the platform has not turned it off. */
export async function googleOn() {
  if (!(await googleClientId())) return false;
  return (await platformSetting('google_signin')) !== 'off';
}

export async function googleSettings() {
  return { googleClientId: (await platformSetting('google_client_id')) || '', googleEnv: !!String(process.env.GOOGLE_CLIENT_ID || '').trim(), googleOn: (await platformSetting('google_signin')) !== 'off' };
}

export async function saveGoogleSettings(b, by) {
  if (b.googleClientId != null) {
    const id = String(b.googleClientId).trim();
    if (id && !/^[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(id)) throw new UserError('That is not a Google Client ID. It ends in .apps.googleusercontent.com');
    await setPlatformSetting('google_client_id', id, by);
  }
  if (b.googleOn != null) await setPlatformSetting('google_signin', b.googleOn ? 'on' : 'off', by);
}

// ---- Google's signing keys, kept as long as Google says (Cache-Control max-age) ----
const g = globalThis;
g.__rdGoogleKeys ||= { keys: new Map(), until: 0 };

/** For tests: use these keys instead of fetching Google's. */
export function setGoogleKeysForTest(jwks, until = Date.now() + 3600e3) {
  g.__rdGoogleKeys = { keys: new Map(jwks.map((j) => [j.kid, crypto.createPublicKey({ key: j, format: 'jwk' })])), until };
}

async function googleKey(kid) {
  const c = g.__rdGoogleKeys;
  if (c.until > Date.now() && c.keys.has(kid)) return c.keys.get(kid);
  const r = await fetch(CERTS, { signal: AbortSignal.timeout(8000) });
  if (!r.ok) throw new UserError('Google could not be reached. Try again, or use the WhatsApp code.', 502);
  const age = Number(/max-age=(\d+)/.exec(r.headers.get('cache-control') || '')?.[1]) || 3600;
  const { keys = [] } = await r.json();
  g.__rdGoogleKeys = { keys: new Map(keys.filter((j) => j.kty === 'RSA').map((j) => [j.kid, crypto.createPublicKey({ key: j, format: 'jwk' })])), until: Date.now() + age * 1000 };
  return g.__rdGoogleKeys.keys.get(kid) || null;
}

const b64json = (s) => JSON.parse(Buffer.from(s, 'base64url').toString('utf8'));

/** Checks a Google ID token (signature, issuer, audience, expiry, nonce) → { sub, email, name }. */
export async function checkGoogleToken(token, { nonce, now = Date.now() } = {}) {
  const fail = () => { throw new UserError('Google sign-in did not work. Please try again.', 401); };
  const parts = String(token || '').split('.');
  if (parts.length !== 3 || token.length > 4096) fail();
  let head, claims;
  try { head = b64json(parts[0]); claims = b64json(parts[1]); } catch { fail(); }
  if (head.alg !== 'RS256' || !head.kid) fail();
  const key = await googleKey(head.kid);
  if (!key) fail();
  const ok = crypto.verify('RSA-SHA256', Buffer.from(`${parts[0]}.${parts[1]}`), key, Buffer.from(parts[2], 'base64url'));
  if (!ok) fail();
  const aud = await googleClientId();
  if (!aud || claims.aud !== aud || !ISSUERS.has(claims.iss)) fail();
  const t = Math.floor(now / 1000);
  if (!(claims.exp > t - 60) || (claims.iat && claims.iat > t + 300)) fail();
  if (!nonce || typeof claims.nonce !== 'string' || claims.nonce.length !== nonce.length
    || !crypto.timingSafeEqual(Buffer.from(claims.nonce), Buffer.from(nonce))) fail();
  if (!claims.sub) fail();
  return { sub: String(claims.sub).slice(0, 64), email: claims.email_verified === false ? '' : String(claims.email || '').slice(0, 160), name: String(claims.name || '') };
}

/** The nonce Google signs into the token: a hash of the one-time cookie, so the raw value never leaves the unit's address. */
export const nonceOf = (raw) => sha(`google:${raw}`);
export const newNonceCookie = () => crypto.randomBytes(24).toString('base64url');

/** "Continue with Google": signs in the person this unit has linked to that Google account. */
export async function googleSignIn(unit, token, rawCookie, { device = '', now = new Date() } = {}) {
  if (!(await googleOn())) throw new UserError('Google sign-in is not turned on.', 403);
  if (unit.status === 'suspended') throw new UserError('Booking for this unit is paused.', 403);
  const gl = await checkGoogleToken(token, { nonce: rawCookie ? nonceOf(rawCookie) : '', now: now.getTime() });
  const k = await db();
  const u = await bk(k, 'bk_users', unit).where({ google_sub: gl.sub }).first();
  if (!u) throw new UserError(`${gl.email || 'This Google account'} is not linked to ${unit.short_name || unit.name} yet. Sign in once with the WhatsApp code, then link Google in My account.`, 404);
  if (u.status !== 'active' || !unitOpenFor(unit, u)) throw new UserError('This account cannot sign in here.', 403);
  const tokenOut = await startSession(unit, u, device, now);
  return { user: u, token: tokenOut };
}

/** My account → Link Google: the signed-in person links the Google account they just chose. */
export async function linkGoogle(unit, user, token, rawCookie) {
  if (!(await googleOn())) throw new UserError('Google sign-in is not turned on.', 403);
  const gl = await checkGoogleToken(token, { nonce: rawCookie ? nonceOf(rawCookie) : '' });
  const k = await db();
  const other = await bk(k, 'bk_users', unit).where({ google_sub: gl.sub }).whereNot({ id: user.id }).first();
  if (other) throw new UserError(`${gl.email || 'This Google account'} is already linked to another person in this unit.`, 409);
  await bk(k, 'bk_users', unit).where({ id: user.id }).update({ google_sub: gl.sub, google_email: gl.email || null });
  return { googleEmail: gl.email || '' };
}

export async function unlinkGoogle(unit, user) {
  const k = await db();
  await bk(k, 'bk_users', unit).where({ id: user.id }).update({ google_sub: null, google_email: null });
  return { googleEmail: '' };
}
