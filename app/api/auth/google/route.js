// Start of "Continue with Google" (mode=login) or My account → Link Google (mode=link), on the unit's address.
// Sets a one-time cookie here and sends the phone to the platform's Google step, which signs a hash of it in.
import { cookies } from 'next/headers';
import { currentPlace, requestHost } from '../../../../lib/request.js';
import { platformDomain, normalizeHost } from '../../../../lib/platform.js';
import { googleOn, newNonceCookie, nonceOf, NONCE_COOKIE } from '../../../../lib/google.js';

export const dynamic = 'force-dynamic';
const secure = () => process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1';

export async function GET(req) {
  const place = await currentPlace();
  const pd = await platformDomain();
  const host = normalizeHost(await requestHost());
  const mode = new URL(req.url).searchParams.get('mode') === 'link' ? 'link' : 'login';
  const back = (path) => new Response(null, { status: 303, headers: { location: path, 'cache-control': 'no-store' } });
  if (place.kind !== 'unit' || !pd || !host || !(await googleOn())) return back(mode === 'link' ? '/' : '/login');
  const raw = newNonceCookie();
  (await cookies()).set(NONCE_COOKIE, raw, { httpOnly: true, secure: secure(), sameSite: 'lax', path: '/', maxAge: 600 });
  const q = new URLSearchParams({ unit: place.unit.slug, back: host, mode, n: nonceOf(raw) });
  return back(`https://${pd}/google?${q}`);
}
