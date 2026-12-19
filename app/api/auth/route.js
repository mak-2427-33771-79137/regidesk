// Sign-in for the unit at this address: { action: 'code' | 'verify' | 'logout' | 'me' | 'google' | 'google.link' | 'google.unlink', mobile, code, resend, credential }
import { currentPlace } from '../../../lib/request.js';
import { requestCode, verifyCode, endSession, userOut, userFromToken } from '../../../lib/signin.js';
import { setSessionCookie, readSessionCookie, clearSessionCookie } from '../../../lib/session.js';
import { UserError } from '../../../lib/util.js';
import { requestAccess } from '../../../lib/people.js';
import { googleSignIn, linkGoogle, unlinkGoogle, NONCE_COOKIE } from '../../../lib/google.js';
import { cookies } from 'next/headers';

/** The one-time cookie from /api/auth/google, used once and then cleared. */
async function takeNonce() {
  const jar = await cookies();
  const v = jar.get(NONCE_COOKIE)?.value || '';
  jar.delete(NONCE_COOKIE);
  return v;
}

export const dynamic = 'force-dynamic';
const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

export async function POST(req) {
  try {
    // only from this site's own pages
    const origin = req.headers.get('origin');
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    if (origin && new URL(origin).host !== host) throw new UserError('Not allowed.', 403);
    const place = await currentPlace();
    if (place.kind !== 'unit') throw new UserError('No unit uses this address.', 404);
    const unit = place.unit;
    const b = await req.json().catch(() => ({}));
    if (b.action === 'code') return json(await requestCode(unit, b.mobile, { resend: !!b.resend }));
    if (b.action === 'verify') {
      const { user, token } = await verifyCode(unit, b.mobile, b.code, { device: req.headers.get('user-agent') });
      await setSessionCookie(unit, token);
      return json({ user: userOut(user) });
    }
    if (b.action === 'logout') {
      await endSession(unit, await readSessionCookie());
      await clearSessionCookie();
      return json({ ok: true });
    }
    if (b.action === 'google') {
      const { user, token } = await googleSignIn(unit, b.credential, await takeNonce(), { device: req.headers.get('user-agent') });
      await setSessionCookie(unit, token);
      return json({ user: userOut(user) });
    }
    if (b.action === 'google.link' || b.action === 'google.unlink') {
      const me = await userFromToken(unit, await readSessionCookie());
      if (!me) throw new UserError('Sign in first.', 401);
      return json(b.action === 'google.link' ? await linkGoogle(unit, me, b.credential, await takeNonce()) : await unlinkGoogle(unit, me));
    }
    if (b.action === 'access') return json(await requestAccess(unit, b));
    if (b.action === 'me') return json({ user: userOut(await userFromToken(unit, await readSessionCookie())) });
    throw new UserError('Unknown action.');
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, e.status);
    console.error('[regidesk] auth', e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
