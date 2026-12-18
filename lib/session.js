// The session cookie for the unit at this address. Cookies are tied to the host (no Domain attribute),
// so a sign-in on 21sikh.regidesk.in is never sent to 3para.regidesk.in.
import { cookies } from 'next/headers';
import { currentPlace } from './request.js';
import { SESSION_COOKIE, userFromToken, sessionDays } from './signin.js';

const secure = () => process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1';

export async function setSessionCookie(unit, token) {
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, { httpOnly: true, secure: secure(), sameSite: 'lax', path: '/', maxAge: (await sessionDays(unit)) * 86400 });
}

export async function readSessionCookie() {
  return (await cookies()).get(SESSION_COOKIE)?.value || null;
}

export async function clearSessionCookie() {
  (await cookies()).delete(SESSION_COOKIE);
}

/** { place, unit, user }: what this visit is for and who is signed in (user null if nobody). */
export async function currentVisit() {
  const place = await currentPlace();
  if (place.kind !== 'unit') return { place, unit: null, user: null };
  const user = await userFromToken(place.unit, await readSessionCookie());
  return { place, unit: place.unit, user };
}
