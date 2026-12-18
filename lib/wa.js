// Sending WhatsApp templates through Meta's Cloud API, from the platform's shared number or a unit's own.
//   Shared number: the environment variables WA_PHONE_ID, WA_TOKEN, WA_WABA_ID and WA_APP_SECRET (set on the
//                  host, never in code), else platform_settings wa_meta = { phoneId, token, version };
//                  templates in platform_settings wa_tpl = { otp: { name, lang } }
//   A unit's own:  unit_settings wa_meta_own (same shape), used when units.wa_mode = 'own'
// Until a number is connected, a sign-in code is written to the server log instead, but only when
// WA_DEV_CODES=1 is set (for testing; never set it on the live site).
import { db } from './db.js';
import { bkInsert } from './unit.js';
import { platformSetting } from './platform.js';
import { unitJson } from './settings.js';
import { isMobile } from './util.js';

const BASE = () => process.env.META_GRAPH_BASE || 'https://graph.facebook.com';
// Template names on the shared number. Meta must approve each one (wording in lib/guestwa.js: GUEST_TPL_TEXT,
// lib/bandlink.js: BAND_TPL_TEXT).
const DEFAULT_TPL = {
  otp: { name: 'forefirst_signin_code', lang: 'en' },
  guest_confirm: { name: 'forefirst_guest_confirm', lang: 'en' },
  guest_change: { name: 'forefirst_guest_change', lang: 'en' },
  guest_cancel: { name: 'forefirst_guest_cancel', lang: 'en' },
  // band payments (wording in lib/bandlink.js: BAND_TPL_TEXT)
  band_pay: { name: 'forefirst_band_pay', lang: 'en' },
  band_bal: { name: 'forefirst_band_bal', lang: 'en' },
  band_got: { name: 'forefirst_band_got', lang: 'en' },
};
const g = globalThis;

/** Tests swap the sender out: setWaSender(async (msg) => ({ id })) */
export function setWaSender(fn) { g.__rdWaSender = fn; }

/** The shared number's keys from the environment; only the ones that are set. */
export function envMeta(env = process.env) {
  const m = { phoneId: env.WA_PHONE_ID, token: env.WA_TOKEN, wabaId: env.WA_WABA_ID, appSecret: env.WA_APP_SECRET, version: env.WA_GRAPH_VERSION };
  return Object.fromEntries(Object.entries(m).filter(([, v]) => v && String(v).trim()).map(([k, v]) => [k, String(v).trim()]));
}

async function config(unit) {
  const j = async (key) => { try { return JSON.parse((await platformSetting(key)) || '{}') || {}; } catch { return {}; } };
  const own = unit?.wa_mode === 'own';
  const meta = own ? await unitJson(unit, 'wa_meta_own') : { ...(await j('wa_meta')), ...envMeta() };
  const tpl = { ...DEFAULT_TPL, ...(own ? await unitJson(unit, 'wa_tpl') : await j('wa_tpl')) };
  return { meta, tpl, ready: !!(meta.token && meta.phoneId) };
}

async function viaMeta(meta, to10, t, vars, buttons) {
  const components = [];
  if (vars.length) components.push({ type: 'body', parameters: vars.map((v) => ({ type: 'text', text: String(v).replace(/\s+/g, ' ').slice(0, 1000) })) });
  buttons.forEach((b, i) => components.push({ type: 'button', sub_type: 'url', index: String(i), parameters: [{ type: 'text', text: String(b) }] }));
  const r = await fetch(`${BASE()}/${meta.version || 'v23.0'}/${meta.phoneId}/messages`, {
    method: 'POST',
    headers: { authorization: `Bearer ${meta.token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to: `91${to10}`, type: 'template', template: { name: t.name, language: { code: t.lang || 'en' }, components } }),
    signal: AbortSignal.timeout(15000),
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j?.error?.message || `Meta answered ${r.status}`);
  return j?.messages?.[0]?.id || null;
}

/**
 * Send one template. Returns { ok, error }. The sign-in code itself is never stored.
 * unit null: from the platform's shared number before a unit exists (sign-up); not logged in bk_wa.
 */
export async function sendWa(unit, to10, tplKey, vars = [], buttons = [], { bookingId = null } = {}) {
  if (!isMobile(to10)) return { ok: false, error: 'No valid 10-digit mobile number.' };
  const k = await db();
  const c = await config(unit);
  const t = c.tpl[tplKey];
  const body = tplKey === 'otp' ? 'Sign-in code sent' : vars.join(' · ').slice(0, 4000);
  const log = (row) => (unit ? bkInsert(k, 'bk_wa', unit, { provider: 'meta', tpl: tplKey, mobile: to10, booking_id: bookingId, body, created_at: new Date(), ...row }) : null);
  try {
    let id = null;
    if (g.__rdWaSender) ({ id } = await g.__rdWaSender({ unit, to10, tplKey, vars, buttons }));
    else if (c.ready && t?.name) id = await viaMeta(c.meta, to10, t, vars, buttons);
    else if (tplKey === 'otp' && process.env.WA_DEV_CODES === '1') console.log(`[regidesk] sign-in code for ${unit?.slug || 'sign-up'}/${to10}: ${vars[0]} (WA_DEV_CODES=1)`);
    else throw new Error('WhatsApp is not connected yet.');
    await log({ msg_id: id, wa_id: id, status: 'sent' });
    return { ok: true };
  } catch (e) {
    await log({ status: 'failed', reason: String(e.message).slice(0, 400) });
    return { ok: false, error: String(e.message).slice(0, 300) };
  }
}
