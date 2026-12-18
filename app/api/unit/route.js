// The unit itself, for its Super Admin: POST { action: 'golive' } asks for the unit to go live.
import { sameOrigin, answer } from '../../../lib/api.js';
import { currentVisit } from '../../../lib/session.js';
import { askLive } from '../../../lib/admin.js';
import { UserError } from '../../../lib/util.js';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return answer('unit', async () => {
    sameOrigin(req);
    const { unit, user } = await currentVisit();
    if (!unit) throw new UserError('No unit uses this address.', 404);
    if (!user) throw new UserError('Please sign in again.', 401);
    const b = await req.json().catch(() => ({}));
    if (b.action === 'golive') return askLive(unit, user);
    throw new UserError('Unknown action.');
  });
}
