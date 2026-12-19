// A guest replies to an invitation from their own link (/i/<token>, from WhatsApp; no sign-in).
// POST { token, reply: 'yes' | 'no', coming, note, room: { inDay, outDay } }
import { sameOrigin, unitHere, answer } from '../../../lib/api.js';
import { replyInvite } from '../../../lib/invites.js';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return answer('invite', async () => {
    sameOrigin(req);
    const unit = await unitHere();
    const b = await req.json().catch(() => ({}));
    return replyInvite(unit, String(b.token || ''), b);
  });
}
