// A guest asks for a guest room from the link an officer sent them (/s/<token>, from WhatsApp; no sign-in).
// POST { token, name, inDay, inHm, outDay, outHm, guests, special }
import { sameOrigin, unitHere, answer } from '../../../lib/api.js';
import { needModule } from '../../../lib/modules.js';
import { askStay } from '../../../lib/stayinvite.js';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return answer('stay', async () => {
    sameOrigin(req);
    const unit = await unitHere();
    await needModule(unit, 'rooms');
    const b = await req.json().catch(() => ({}));
    return askStay(unit, String(b.token || ''), b);
  });
}
