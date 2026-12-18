// A band payment screenshot the person booking uploaded: the PRI clerk and approvers. ?id=<band booking>&bal=1
import { unitHere } from '../../../../lib/api.js';
import { userFromToken } from '../../../../lib/signin.js';
import { readSessionCookie } from '../../../../lib/session.js';
import { shotFile } from '../../../../lib/bandlink.js';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  try {
    const unit = await unitHere();
    const u = await userFromToken(unit, await readSessionCookie());
    if (!u) return new Response('Please sign in again.', { status: 401 });
    const q = new URL(req.url).searchParams;
    const f = await shotFile(unit, u, q.get('id'), !!q.get('bal'));
    if (!f) return new Response('No screenshot.', { status: 404 });
    return new Response(f.buf, { headers: { 'content-type': f.type, 'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'inline' } });
  } catch (e) {
    return new Response(e.status === 403 ? 'Not allowed.' : 'Not found.', { status: e.status || 404 });
  }
}
