// Mess bills as Excel: ?month=2026-12 (the month's bills), ?officer=<bill id> or ?guest=<booking id> (one bill).
import { unitHere } from '../../../../lib/api.js';
import { userFromToken } from '../../../../lib/signin.js';
import { readSessionCookie } from '../../../../lib/session.js';
import { monthWorkbook, officerWorkbook, guestWorkbook } from '../../../../lib/messexport.js';
import { UserError } from '../../../../lib/util.js';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  try {
    const unit = await unitHere();
    const u = await userFromToken(unit, await readSessionCookie());
    if (!u) return new Response('Please sign in again.', { status: 401 });
    const q = new URL(req.url).searchParams;
    const f = q.get('officer') ? await officerWorkbook(unit, u, q.get('officer'))
      : q.get('guest') ? await guestWorkbook(unit, u, q.get('guest'))
        : await monthWorkbook(unit, u, q.get('month'));
    return new Response(f.buf, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'content-disposition': `attachment; filename="${f.name}"`,
        'cache-control': 'private, no-store', 'x-content-type-options': 'nosniff',
      },
    });
  } catch (e) {
    if (e instanceof UserError) return new Response(e.message, { status: e.status || 400 });
    console.error('[regidesk] mess export', e);
    return new Response('Something went wrong. Please try again.', { status: 500 });
  }
}
