// For Hostinger and uptime checks: is the app up, and can it reach the database?
import { db } from '../../../lib/db.js';
import { currentPlace } from '../../../lib/request.js';

export const dynamic = 'force-dynamic';

export async function GET(req) {
  const t = Date.now();
  try {
    const k = await db();
    await k.raw('select 1');
    // ?who=1: which unit this address opens (used to check a unit's own address is connected)
    let unit;
    if (new URL(req.url).searchParams.get('who')) { const p = await currentPlace(); unit = p.kind === 'unit' ? p.unit.slug : null; }
    return Response.json({ ok: true, db: true, ms: Date.now() - t, ...(unit !== undefined ? { unit } : {}) }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return Response.json({ ok: false, db: false }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
