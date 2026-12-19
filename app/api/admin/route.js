// Platform admin, on the platform's own address only. POST { action, ... }
//   code, verify, logout: sign-in with a WhatsApp code
//   units { status, before }, contacts { id }, move { id, move, reason }: the units
//   modules { id }, module.allow { id, key, allowed }: what each unit may use
//   domains { id }, domains.waiting, domain.remove { unitId, id }: units' own addresses
//   settings, settings.save { domain, approval }, admin.add { name, mobile }, admin.remove { id }
//   sup.list { filter, before }, sup.get / sup.reply { body, note } / sup.assign { to } / sup.ticket / sup.solve { id },
//   sup.online { online }, sup.settings, sup.settings.save: Support (help chat and tickets)
//   art.list, art.save { id?, title, cat, body, keywords, status, sort }, art.delete { id }, art.misses.clear: help articles
import { headers } from 'next/headers';
import { sameOrigin, answer } from '../../../lib/api.js';
import { UserError } from '../../../lib/util.js';
import { adminCode, adminVerify, adminSignOut, listUnits, unitContacts, moveUnit, adminSettings, saveSettings, addAdmin, removeAdmin, modulesOf, allowModule } from '../../../lib/admin.js';
import { adminDomains, domainsToConnect, adminRemoveDomain } from '../../../lib/domains.js';
import { supportList, supportGet, supportReply, supportAssign, supportToTicket, supportSolve, supportOnline, supportAdmin, saveSupportSettings } from '../../../lib/support.js';
import { articlesAdmin, saveArticle, deleteArticle, clearMisses } from '../../../lib/helparticles.js';
import { onPlatform, currentAdmin, setAdminCookie, readAdminCookie, clearAdminCookie } from '../../../lib/adminVisit.js';

export const dynamic = 'force-dynamic';

const SIGNED_IN = {
  units: (a, b) => listUnits(b),
  contacts: (a, b) => unitContacts(b.id),
  move: (a, b) => moveUnit(a, b.id, b.move, b.reason),
  modules: (a, b) => modulesOf(b.id),
  'module.allow': (a, b) => allowModule(b.id, b.key, b.allowed),
  domains: (a, b) => adminDomains(b.id),
  'domains.waiting': () => domainsToConnect(),
  'domain.remove': (a, b) => adminRemoveDomain(b.unitId, b.id),
  settings: () => adminSettings(),
  'settings.save': (a, b) => saveSettings(a, b),
  'admin.add': (a, b) => addAdmin(b),
  'admin.remove': (a, b) => removeAdmin(a, b.id),
  'sup.list': supportList,
  'sup.get': supportGet,
  'sup.reply': supportReply,
  'sup.assign': supportAssign,
  'sup.ticket': supportToTicket,
  'sup.solve': supportSolve,
  'sup.online': supportOnline,
  'sup.settings': (a) => supportAdmin(a),
  'sup.settings.save': saveSupportSettings,
  'art.list': articlesAdmin,
  'art.save': saveArticle,
  'art.delete': deleteArticle,
  'art.misses.clear': clearMisses,
};

export async function POST(req) {
  return answer('admin', async () => {
    sameOrigin(req);
    if (!(await onPlatform())) throw new UserError('Not found.', 404);
    const b = await req.json().catch(() => ({}));
    if (b.action === 'code') return adminCode(b.mobile, { resend: !!b.resend });
    if (b.action === 'verify') {
      await setAdminCookie(await adminVerify(b.mobile, b.code, { device: (await headers()).get('user-agent') }));
      return { ok: true };
    }
    if (b.action === 'logout') { await adminSignOut(await readAdminCookie()); await clearAdminCookie(); return { ok: true }; }
    const fn = SIGNED_IN[b.action];
    if (!fn) throw new UserError('Unknown action.');
    const admin = await currentAdmin();
    if (!admin) throw new UserError('Please sign in again.', 401);
    return fn(admin, b);
  });
}
