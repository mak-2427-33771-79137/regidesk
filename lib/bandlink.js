// The band booking's own page and its WhatsApp, as Forefirst Booking does them (kainlee worker.js sendBandPay /
// sendBandBal / sendBandGot and app/booking/pay/[token]), made per unit:
//   1. The PRI clerk (or the CO, 2IC, Super Admin) taps "Ask for the advance" or "Ask for the balance": the person
//      booking gets a WhatsApp with the amount and a link to the booking's page.
//   2. On that page (no sign-in: the link's random token is the key, and only at this unit's address) they see
//      the amount and the unit's account, and upload the payment screenshot with the UTR.
//   3. They get "received" on WhatsApp; the PRI clerk sees "Screenshot to check", opens it and marks the payment.
// Nothing goes out while the unit is not live. The account details are a unit setting (Settings › Band fees).
import crypto from 'node:crypto';
import { db } from './db.js';
import { bk, unitUrl } from './unit.js';
import { unitJson, setUnitSetting } from './settings.js';
import { sendWa } from './wa.js';
import { isMobile, UserError } from './util.js';
import { istDay, hrs, isCommand, log } from './booking.js';
import { BAND_NAME } from './bands.js';
import { bandFees, bandMoney, mayPay, seesMoney, inr } from './bandpay.js';
import { MAX_FILE, ALLOWED, TYPES, sniff, saveFile, readFile, eraseFiles } from './files.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const str = (v, n) => String(v ?? '').trim().replace(/\s+/g, ' ').slice(0, n);

/** The wording to submit to Meta (category Utility). {{n}} are filled in by the app. */
export const BAND_TPL_TEXT = {
  band_pay: 'Jai Hind {{1}},\nThe {{2}} is booked for {{3}}.\nTo confirm the booking, please pay the advance of {{4}} and upload the payment screenshot here: {{5}}',
  band_bal: 'Jai Hind {{1}},\nThe balance for the {{2}} on {{3}} is {{4}}. Please pay it and upload the payment screenshot here: {{5}}\nThank you.',
  band_got: 'Jai Hind {{1}},\nWe have received your payment screenshot for the {{2}} on {{3}}. Thank you.',
};

const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const dayLabel = (day) => `${DOW[new Date(`${day}T12:00:00Z`).getUTCDay()]} ${Number(day.slice(8, 10))} ${MON[Number(day.slice(5, 7)) - 1]}`;
const lastDay = (r) => istDay(new Date(new Date(r.end_at).getTime() - 1));
const daysText = (r) => (lastDay(r) !== istDay(r.start_at) ? `${dayLabel(istDay(r.start_at))} – ${dayLabel(lastDay(r))}` : dayLabel(istDay(r.start_at)));
const whenText = (r) => (r.time_tbc ? `${daysText(r)} (time to be confirmed)` : `${daysText(r)}, ${hrs(r.start_at)}–${hrs(r.end_at)}`);
const who = (r) => r.contact_name || 'Sir';
const okToken = (t) => /^[A-Za-z0-9_-]{8,24}$/.test(String(t || ''));

// ---------------------------------------------------------------- the unit's account
const ACC_KEYS = ['accName', 'accNo', 'ifsc', 'bank', 'upi'];
export async function bandAccount(unit) {
  const a = await unitJson(unit, 'band_account', {});
  return Object.fromEntries(ACC_KEYS.map((key) => [key, String(a[key] || '')]));
}
export const accountLines = (a) => [a.accName, a.accNo && `A/c ${a.accNo}`, a.ifsc && `IFSC ${a.ifsc}`, a.bank, a.upi && `UPI ${a.upi}`].filter(Boolean);

/** Where the person booking pays: the CO, 2IC and Super Admin. */
export async function saveBandAccount(unit, u, b) {
  if (!isCommand(u)) bad('Only the CO, 2IC and Super Admin can change the account details.', 403);
  const a = { accName: str(b.accName, 80), accNo: str(b.accNo, 24).replace(/\s/g, ''), ifsc: str(b.ifsc, 11).toUpperCase(), bank: str(b.bank, 80), upi: str(b.upi, 60) };
  if (a.accNo && !/^\d{6,20}$/.test(a.accNo)) bad('The account number must be 6 to 20 digits.');
  if (a.ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(a.ifsc)) bad('The IFSC must be 11 characters, like SBIN0001234.');
  if (a.upi && !/^[\w.-]{2,}@[\w.-]{2,}$/.test(a.upi)) bad('The UPI ID looks wrong (like name@bank).');
  if (a.accNo && (!a.accName || !a.ifsc)) bad('Enter the account name and the IFSC with the account number.');
  await setUnitSetting(unit, 'band_account', a);
  const k = await db();
  await log(k, unit, u, 'band.account', `Band payment account: ${accountLines(a).join(' · ') || 'removed'}`);
  return { ok: true, account: a };
}

// ---------------------------------------------------------------- asking on WhatsApp
const pageUrl = async (unit, token) => `${(await unitUrl(unit)) || ''}/p/${token}`;
async function tokenOf(k, unit, r) {
  if (r.pay_token) return r.pay_token;
  const token = crypto.randomBytes(9).toString('base64url');
  await bk(k, 'bk_bands', unit).where({ id: r.id }).whereNull('pay_token').update({ pay_token: token });
  return (await bk(k, 'bk_bands', unit).where({ id: r.id }).first()).pay_token;
}

/** Ask the person booking for the advance or the balance on WhatsApp, with the link to the booking's page. */
export async function askPay(unit, u, b) {
  if (!mayPay(u)) bad('Only the PRI clerk, the CO, 2IC and Super Admin can ask for band payments.', 403);
  const k = await db();
  const r = await bk(k, 'bk_bands', unit).where({ id: Number(b.id) || 0 }).first();
  if (!r || r.status !== 'confirmed') bad('Band booking not found.', 404);
  if (unit.status !== 'live') bad('Your unit is not live yet, so no WhatsApp goes to people outside it.', 409);
  if (r.nocharge) bad('This booking is No charge: there is nothing to ask for.', 409);
  if (!isMobile(r.contact_mobile || '')) bad('There is no contact mobile on this booking. Add it with Change.');
  const f = await bandFees(unit);
  const m = bandMoney(r, f);
  if (!m.known) bad('Set Serving or Retired on the booking first (Change), so the fee is known.');
  const balance = b.what === 'balance';
  if (!balance && m.advPaid) bad('The advance is already received.', 409);
  if (balance && !m.advPaid) bad('Ask for the advance first: the balance is asked once the advance is in.', 409);
  if (balance && !m.balance) bad('Nothing is due: the booking is paid in full.', 409);
  const token = await tokenOf(k, unit, r);
  const link = await pageUrl(unit, token);
  const amount = balance ? m.balance : m.advance;
  const vars = balance
    ? [who(r), BAND_NAME[r.band], `${daysText(r)} (${m.played} hours${m.perDay.length > 1 ? ` over ${m.perDay.length} days` : ''})`, inr(amount), link]
    : [who(r), BAND_NAME[r.band], `${r.occasion} on ${whenText(r)}${r.venue ? ` at ${r.venue}` : ''}`, inr(amount), link];
  const res = await sendWa(unit, r.contact_mobile, balance ? 'band_bal' : 'band_pay', vars);
  const now = new Date();
  if (res.ok) {
    await bk(k, 'bk_bands', unit).where({ id: r.id }).update(balance
      ? { bal_asked_at: now, bal_ask_count: Number(r.bal_ask_count || 0) + 1, ...(r.bal_status ? {} : { bal_status: 'asked' }) }
      : { pay_asked_at: now, pay_amount: amount, pay_error: null, ...(r.pay_status ? {} : { pay_status: 'asked' }) });
  } else if (!balance) await bk(k, 'bk_bands', unit).where({ id: r.id }).update({ pay_error: String(res.error).slice(0, 300) });
  await log(k, unit, u, res.ok ? `band.${balance ? 'bal' : 'pay'}.asked` : 'band.wa.failed', `${BAND_NAME[r.band]} · ${r.occasion}: ${balance ? 'balance' : 'advance'} ${inr(amount)} ${res.ok ? 'asked on WhatsApp' : `not sent (${res.error})`}`);
  if (!res.ok) bad(`Not sent: ${res.error}`, 502);
  return { ok: true, link };
}

// ---------------------------------------------------------------- the booking's own page
/** What the page shows, or null (wrong link, or a booking of another unit). */
export async function payPage(unit, token) {
  if (!okToken(token)) return null;
  const k = await db();
  const r = await bk(k, 'bk_bands', unit).where({ pay_token: token }).first();
  if (!r) return null;
  const m = bandMoney(r, await bandFees(unit));
  const due = r.status !== 'confirmed' || m.nocharge ? null : !m.advPaid ? 'advance' : m.balance ? 'balance' : null;
  const uploaded = due === 'advance' ? r.pay_status === 'uploaded' : due === 'balance' ? r.bal_status === 'uploaded' : false;
  return {
    band: BAND_NAME[r.band], occasion: r.occasion, when: whenText(r), venue: r.venue || '', who: who(r),
    status: r.status, nocharge: m.nocharge, due, amount: due === 'advance' ? m.advance : due === 'balance' ? m.balance : 0,
    advPaid: m.advPaid, total: m.total, paid: m.paid, uploaded, account: accountLines(await bandAccount(unit)),
  };
}

/** The person booking uploads the payment screenshot. file: { buf, type }. */
export async function uploadShot(unit, token, { buf, type, ref }) {
  if (!okToken(token)) bad('This link is not valid.', 404);
  const k = await db();
  const r = await bk(k, 'bk_bands', unit).where({ pay_token: token }).first();
  if (!r || r.status !== 'confirmed') bad('This band booking is not found or has been cancelled.', 404);
  const m = bandMoney(r, await bandFees(unit));
  if (m.nocharge) bad('This booking is No charge: nothing is to be paid.', 409);
  const balance = !!m.advPaid;
  if (balance && !m.balance) bad('The booking is paid in full. Thank you.', 409);
  if (!buf?.length) bad('Choose the payment screenshot.');
  if (buf.length > MAX_FILE) bad('That file is larger than 10 MB.');
  const mime = sniff(buf, type);
  if (!mime || !ALLOWED[mime]) bad('Only a photo (JPG, PNG, WEBP, HEIC) or a PDF can be uploaded.');
  const utr = str(ref, 60).replace(/[^\w\- /]/g, '');
  const stored = await saveFile(buf, mime);
  const now = new Date();
  const old = balance ? r.bal_file : r.pay_file;
  try {
    await bk(k, 'bk_bands', unit).where({ id: r.id }).update(balance
      ? { bal_file: stored, bal_file_gone: false, bal_ref: utr || null, bal_status: 'uploaded', bal_uploaded_at: now }
      : { pay_file: stored, pay_file_gone: false, pay_ref: utr || null, pay_status: 'uploaded', pay_uploaded_at: now });
  } catch (e) { await eraseFiles([stored]); throw e; }
  if (old) await eraseFiles([old]);
  await log(k, unit, null, `band.${balance ? 'bal' : 'pay'}.uploaded`, `${BAND_NAME[r.band]} · ${r.occasion}: ${balance ? 'balance' : 'advance'} screenshot uploaded by ${who(r)}${utr ? ` (UTR ${utr})` : ''}`);
  if (unit.status === 'live' && isMobile(r.contact_mobile || '')) await sendWa(unit, r.contact_mobile, 'band_got', [who(r), BAND_NAME[r.band], daysText(r)]);
  return { ok: true, kind: balance ? 'balance' : 'advance' };
}

/** A screenshot, for the PRI clerk and approvers. Returns { buf, type } or null. */
export async function shotFile(unit, u, id, balance) {
  if (!seesMoney(u)) bad('Not allowed.', 403);
  const k = await db();
  const r = await bk(k, 'bk_bands', unit).where({ id: Number(id) || 0 }).first();
  const f = balance ? r?.bal_file : r?.pay_file;
  if (!f) return null;
  try { return { buf: await readFile(f), type: TYPES[f.split('.').pop()] || 'application/octet-stream' }; } catch { return null; }
}
