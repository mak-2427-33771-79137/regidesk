// Shared by the API routes: only this site's own pages may call them, and answers are never cached.
import { currentPlace } from './request.js';
import { UserError } from './util.js';

export const json = (body, status = 200) => Response.json(body, { status, headers: { 'cache-control': 'no-store' } });

/** Refuses a request sent from another site's page. */
export function sameOrigin(req) {
  const origin = req.headers.get('origin');
  const host = (req.headers.get('x-forwarded-host') || req.headers.get('host') || '').split(',')[0].trim();
  if (origin && new URL(origin).host !== host) throw new UserError('Not allowed.', 403);
}

/** The unit at this address, or a 404 for the person. */
export async function unitHere() {
  const place = await currentPlace();
  if (place.kind !== 'unit') throw new UserError('No unit uses this address.', 404);
  return place.unit;
}

/** Runs fn and turns a UserError into its message; anything else is logged and answered with a plain 500. */
export async function answer(name, fn) {
  try {
    return json(await fn());
  } catch (e) {
    if (e instanceof UserError) return json({ error: e.message }, e.status);
    console.error(`[regidesk] ${name}`, e);
    return json({ error: 'Something went wrong. Please try again.' }, 500);
  }
}
