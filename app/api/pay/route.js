// The person booking a band uploads the payment screenshot from the booking's page (link from WhatsApp, no
// sign-in). multipart: token, file, ref.
import { sameOrigin, unitHere, answer } from '../../../lib/api.js';
import { uploadShot } from '../../../lib/bandlink.js';
import { UserError } from '../../../lib/util.js';

export const dynamic = 'force-dynamic';

export async function POST(req) {
  return answer('pay', async () => {
    sameOrigin(req);
    const unit = await unitHere();
    let form;
    try { form = await req.formData(); } catch { throw new UserError('The file could not be read. It may be larger than 10 MB.'); }
    const file = form.get('file');
    if (!file || typeof file === 'string' || !file.size) throw new UserError('Choose the payment screenshot.');
    if (file.size > 10 * 1024 * 1024) throw new UserError('That file is larger than 10 MB.');
    return uploadShot(unit, String(form.get('token') || ''), { buf: Buffer.from(await file.arrayBuffer()), type: file.type, ref: form.get('ref') });
  });
}
