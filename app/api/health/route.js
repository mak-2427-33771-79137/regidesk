// For Hostinger and uptime checks: is the app up, and can it reach the database?
import { db } from '../../../lib/db.js';

export const dynamic = 'force-dynamic';

export async function GET() {
  const t = Date.now();
  try {
    const k = await db();
    await k.raw('select 1');
    return Response.json({ ok: true, db: true, ms: Date.now() - t }, { headers: { 'cache-control': 'no-store' } });
  } catch {
    return Response.json({ ok: false, db: false }, { status: 503, headers: { 'cache-control': 'no-store' } });
  }
}
