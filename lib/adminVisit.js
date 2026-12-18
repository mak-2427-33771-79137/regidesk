// The platform admin's cookie and visit. Host-only (no Domain attribute), so it is never sent to a unit's address.
import { cookies } from 'next/headers';
import { currentPlace } from './request.js';
import { platformDomain } from './platform.js';
import { ADMIN_COOKIE, adminFromToken } from './admin.js';

const secure = () => process.env.NODE_ENV === 'production' && process.env.INSECURE_COOKIES !== '1';

export async function setAdminCookie(token) {
  (await cookies()).set(ADMIN_COOKIE, token, { httpOnly: true, secure: secure(), sameSite: 'strict', path: '/', maxAge: 30 * 86400 });
}
export async function readAdminCookie() { return (await cookies()).get(ADMIN_COOKIE)?.value || null; }
export async function clearAdminCookie() { (await cookies()).delete(ADMIN_COOKIE); }

/** True on the platform's own address (or the bare app before a platform address is set). */
export async function onPlatform() {
  const place = await currentPlace();
  return place.kind === 'platform' || (place.kind === 'none' && !(await platformDomain()));
}

/** The signed-in platform admin, or null. */
export async function currentAdmin() {
  return adminFromToken(await readAdminCookie());
}
