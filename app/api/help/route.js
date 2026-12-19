// Help chat for the person signed in to the unit at this address. POST { action, ... }
//   state: live chat or not, greeting, my questions · start { body, page } · send { id, body }
//   thread { id }: one question with its messages · solved { id, rating }
//   ask { q }: the help bot's best articles · article { id } · feedback { id, yes }
import { sameOrigin, answer } from '../../../lib/api.js';
import { currentVisit } from '../../../lib/session.js';
import { UserError } from '../../../lib/util.js';
import { helpAsk, helpArticle, helpFeedback } from '../../../lib/helparticles.js';
import { helpState, helpStart, helpSend, helpThread, helpSolved } from '../../../lib/support.js';

export const dynamic = 'force-dynamic';

const ACTIONS = { state: helpState, start: helpStart, send: helpSend, thread: helpThread, solved: helpSolved, ask: helpAsk, article: helpArticle, feedback: helpFeedback };

export async function POST(req) {
  return answer('help', async () => {
    sameOrigin(req);
    const { unit, user } = await currentVisit();
    if (!unit) throw new UserError('No unit uses this address.', 404);
    if (!user) throw new UserError('Please sign in again.', 401);
    const b = await req.json().catch(() => ({}));
    const fn = ACTIONS[b.action];
    if (!fn) throw new UserError('Unknown action.');
    return fn(unit, user, b);
  });
}
