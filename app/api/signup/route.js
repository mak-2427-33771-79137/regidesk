// Registering a new unit, from the platform's own address only. POST { action: 'check' | 'start' | 'finish', ... }
import { sameOrigin, answer } from '../../../lib/api.js';
import { currentPlace } from '../../../lib/request.js';
import { platformDomain } from '../../../lib/platform.js';
import { UserError } from '../../../lib/util.js';
import { slugFree, startSignup, finishSignup } from '../../../lib/signup.js';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return answer('signup', async () => {
    sameOrigin(req);
    const place = await currentPlace();
    // the platform's address; before one is set, the bare app (first set-up) counts as the platform
    if (!(place.kind === 'platform' || (place.kind === 'none' && !(await platformDomain())))) throw new UserError('Register a unit from the main site.', 404);
    const b = await req.json().catch(() => ({}));
    if (b.action === 'check') return slugFree(b.slug);
    if (b.action === 'start') return startSignup(b);
    if (b.action === 'finish') return finishSignup(b);
    throw new UserError('Unknown action.');
  });
}
