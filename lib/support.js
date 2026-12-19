// Help chat and support (modelled on Thouram's): anyone signed in to a unit taps Help and writes to the
// Regidesk team. While someone from the team is online in working hours (IST) it is a live chat; otherwise
// it is saved as a ticket (R-1001…) and answered later. The team works from Platform admin › Support.
//
// The sup_* tables are the platform's, not a unit's: the team's inbox reads across units. The unit side
// below always reads by (unit_id, user_id), so a person only ever sees their own questions.
import { db } from './db.js';
import { platformSetting, setPlatformSetting } from './platform.js';
import { unitUrl } from './unit.js';
import { roleText } from './people.js';
import { fullName, UserError } from './util.js';
import { popularArticles } from './helparticles.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const IST = 5.5 * 3600e3;
const PAGE = 50;
const MAX_BODY = 2000;
const ONLINE_MS = 2 * 60e3;
const ref = (t) => (t.ticket_no ? `R-${t.ticket_no}` : null);
const isHm = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || ''));

// ---------------------------------------------------------------- settings (Platform admin › Support › Settings)
export const SUPPORT_DEFAULTS = {
  chatOn: true, // live chat when someone is online
  from: '09:00', to: '19:00', days: [1, 2, 3, 4, 5, 6], // IST, Mon–Sat
  ticketHours: 8, // working hours to answer a ticket
  greeting: 'Ask anything about Regidesk. I look in our help articles first, and a person from the Regidesk team is one tap away.',
  offline: 'Our team is offline right now. We saved your question and will reply here, usually by the next working day.',
};

export async function supportSettings() {
  let v = {};
  try { v = JSON.parse((await platformSetting('support')) || '{}') || {}; } catch { v = {}; }
  return { ...SUPPORT_DEFAULTS, ...v };
}

export async function saveSupportSettings(admin, b) {
  const s = await supportSettings();
  const next = { ...s };
  if ('chatOn' in b) next.chatOn = !!b.chatOn;
  if ('from' in b || 'to' in b) {
    const from = String(b.from ?? s.from); const to = String(b.to ?? s.to);
    if (!isHm(from) || !isHm(to)) bad('Enter the hours as HH:MM, for example 09:00.');
    if (to <= from) bad('The closing time must be after the opening time.');
    next.from = from; next.to = to;
  }
  if ('days' in b) {
    const days = [...new Set((Array.isArray(b.days) ? b.days : []).map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))].sort();
    if (!days.length) bad('Choose at least one working day.');
    next.days = days;
  }
  if ('ticketHours' in b) {
    const h = Number(b.ticketHours);
    if (!Number.isInteger(h) || h < 1 || h > 72) bad('Answer tickets within 1 to 72 working hours.');
    next.ticketHours = h;
  }
  for (const key of ['greeting', 'offline']) {
    if (key in b) {
      const t = String(b[key] || '').trim();
      if (!t) bad(key === 'greeting' ? 'Write a greeting.' : 'Write the message for when the team is offline.');
      next[key] = t.slice(0, 300);
    }
  }
  await setPlatformSetting('support', JSON.stringify(next), admin?.name || null);
  return supportAdmin(admin);
}

/** Is it working hours (IST) now? */
export function inHours(s, now = new Date()) {
  const d = new Date(now.getTime() + IST);
  if (!s.days.includes(d.getUTCDay())) return false;
  const hm = d.toISOString().slice(11, 16);
  return hm >= s.from && hm < s.to;
}

/** "Mon–Sat, 9 am – 7 pm IST" */
export function hoursText(s) {
  const days = [...s.days].sort();
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1] + 1);
  const t = (v) => { let [h, m] = v.split(':').map(Number); const ap = h >= 12 ? 'pm' : 'am'; h = h % 12 || 12; return h + (m ? ':' + String(m).padStart(2, '0') : '') + ' ' + ap; };
  return `${run ? `${DAYS[days[0]]}–${DAYS[days[days.length - 1]]}` : days.map((d) => DAYS[d]).join(', ')}, ${t(s.from)} – ${t(s.to)} IST`;
}

async function onlineAgents(k, now = new Date()) {
  return k('sup_agents as a').join('platform_admins as p', 'p.id', 'a.admin_id')
    .where({ 'a.status': 'online', 'p.status': 'active' }).where('a.last_ping', '>=', new Date(now.getTime() - ONLINE_MS)).select('p.id', 'p.name');
}

/** Live chat is offered only with chat on, in working hours, and someone from the team online. */
export async function liveOpen(now = new Date()) {
  const s = await supportSettings();
  if (!s.chatOn || !inHours(s, now)) return false;
  return (await onlineAgents(await db(), now)).length > 0;
}

// ---------------------------------------------------------------- the unit side (Help button)
const threadOut = (t) => ({
  id: t.id, ref: ref(t), channel: t.channel, status: t.status, subject: t.subject, at: t.last_msg_at,
  unread: t.team_last_id > t.unit_seen_id, rated: !!t.rating,
});
const msgOut = (m) => ({ id: m.id, who: m.who, author: m.who === 'team' ? String(m.author || 'Regidesk team').split(' ')[0] : null, body: m.body, at: m.created_at });

function cleanBody(v) {
  const t = String(v || '').replace(/\r\n/g, '\n').trim();
  if (!t) bad('Write your question first.');
  if (t.length > MAX_BODY) bad(`Keep it under ${MAX_BODY} letters, or send it in two parts.`);
  return t;
}

// a little protection against floods: 30 messages in 10 minutes for one person
const g = globalThis;
g.__rdSupRate ||= new Map();
function slow(key, now = Date.now()) {
  const list = (g.__rdSupRate.get(key) || []).filter((t) => now - t < 600e3);
  list.push(now);
  g.__rdSupRate.set(key, list);
  if (list.length > 30) bad('Too many messages. Please wait a few minutes.', 429);
}
export function clearSupportRate() { g.__rdSupRate.clear(); }

const mine = (k, unit, u) => k('sup_threads').where({ unit_id: unit.id, user_id: u.id });
async function myThread(k, unit, u, id) {
  const t = await mine(k, unit, u).where({ id: Number(id) || 0 }).first();
  if (!t) bad('That question was not found.', 404);
  return t;
}

/** What the Help panel opens with: live chat or not, popular articles, and the person's last 10 questions.
 *  2 queries (the articles come from a 60-second cache). */
export async function helpState(unit, u) {
  const k = await db();
  const s = await supportSettings();
  const [live, threads, popular] = await Promise.all([liveOpen(), mine(k, unit, u).orderBy('id', 'desc').limit(10), popularArticles()]);
  const list = threads.map(threadOut);
  return { live, hours: hoursText(s), greeting: s.greeting, offline: s.offline, ticketHours: s.ticketHours, popular, threads: list, unread: list.filter((t) => t.unread).length };
}

/** A new question: a live chat when the team is there, else a ticket. */
export async function helpStart(unit, u, b, now = new Date()) {
  const body = cleanBody(b.body);
  slow(`${unit.id}:${u.id}`);
  const k = await db();
  const live = await liveOpen(now);
  const s = await supportSettings();
  const id = await k.transaction(async (trx) => {
    const [tid] = await trx('sup_threads').insert({
      unit_id: unit.id, user_id: u.id, name: fullName(u) || 'Unit member', mobile: u.mobile || null, role_text: roleText(u).slice(0, 40),
      channel: live ? 'chat' : 'ticket', status: 'open', subject: body.split('\n')[0].slice(0, 160), page: String(b.page || '').slice(0, 60) || null,
      last_msg_at: now, last_from: 'unit', created_at: now,
    });
    const [mid] = await trx('sup_msgs').insert({ thread_id: tid, who: 'unit', author: fullName(u), author_id: u.id, body, created_at: now });
    const patch = { unit_last_id: mid };
    if (!live) {
      patch.ticket_no = 1000 + tid;
      const [sid] = await trx('sup_msgs').insert({ thread_id: tid, who: 'system', body: `${s.offline} Your ticket is R-${1000 + tid}.`, created_at: now });
      patch.team_last_id = sid; patch.unit_seen_id = sid;
    }
    await trx('sup_threads').where({ id: tid }).update(patch);
    return tid;
  });
  return helpThread(unit, u, { id });
}

/** Write again in one of my questions. A solved one opens again. */
export async function helpSend(unit, u, b, now = new Date()) {
  const body = cleanBody(b.body);
  slow(`${unit.id}:${u.id}`);
  const k = await db();
  const t = await myThread(k, unit, u, b.id);
  const [mid] = await k('sup_msgs').insert({ thread_id: t.id, who: 'unit', author: fullName(u), author_id: u.id, body, created_at: now });
  await k('sup_threads').where({ id: t.id }).update({ status: 'open', last_msg_at: now, last_from: 'unit', unit_last_id: mid, solved_at: null, solved_by: null });
  return helpThread(unit, u, { id: t.id });
}

/** One of my questions with its messages (never the team's private notes). Marks them read. */
export async function helpThread(unit, u, b) {
  const k = await db();
  const t = await myThread(k, unit, u, b.id);
  const msgs = await k('sup_msgs').where({ thread_id: t.id }).whereIn('who', ['unit', 'team', 'system']).orderBy('id').limit(500);
  if (t.team_last_id > t.unit_seen_id) await k('sup_threads').where({ id: t.id }).update({ unit_seen_id: t.team_last_id });
  return { thread: { ...threadOut({ ...t, unit_seen_id: t.team_last_id }), live: t.channel === 'chat' }, msgs: msgs.map(msgOut) };
}

/** "That solved it", with an optional 1–5 rating. */
export async function helpSolved(unit, u, b, now = new Date()) {
  const k = await db();
  const t = await myThread(k, unit, u, b.id);
  const r = Number(b.rating);
  const patch = { status: 'solved', solved_at: t.solved_at || now, solved_by: t.solved_by || fullName(u) };
  if (Number.isInteger(r) && r >= 1 && r <= 5) patch.rating = r;
  await k('sup_threads').where({ id: t.id }).update(patch);
  return helpThread(unit, u, { id: t.id });
}

// ---------------------------------------------------------------- the team side (Platform admin › Support)
const FILTERS = {
  needs: (q) => q.where('t.status', 'open'),
  chats: (q) => q.whereIn('t.status', ['open', 'pending']).where('t.channel', 'chat'),
  tickets: (q) => q.whereIn('t.status', ['open', 'pending']).where('t.channel', 'ticket'),
  waiting: (q) => q.where('t.status', 'pending'),
  solved: (q) => q.where('t.status', 'solved'),
};

/** How many need a reply, live chats and tickets that are not solved: one grouped query on (status, …). */
export async function supportCounts() {
  const k = await db();
  const rows = await k('sup_threads').whereIn('status', ['open', 'pending']).groupBy('status', 'channel').select('status', 'channel').count('id as n');
  const c = { needs: 0, chats: 0, tickets: 0, waiting: 0 };
  for (const r of rows) {
    const n = Number(r.n);
    if (r.status === 'open') c.needs += n;
    if (r.status === 'pending') c.waiting += n;
    if (r.channel === 'chat') c.chats += n; else c.tickets += n;
  }
  return c;
}

/** The inbox list, 50 at a time, newest first. Calling it also keeps the caller "seen" for live chat. */
export async function supportList(admin, b = {}) {
  const k = await db();
  await ping(k, admin);
  const filter = b.filter === 'mine' ? 'mine' : FILTERS[b.filter] ? b.filter : 'needs';
  let q = k('sup_threads as t').leftJoin('units as u', 'u.id', 't.unit_id');
  q = filter === 'mine' ? q.where({ 't.assignee_id': admin.id }).whereIn('t.status', ['open', 'pending']) : FILTERS[filter](q);
  if (b.before) q = q.where('t.last_msg_at', '<', new Date(b.before));
  const rows = await q.orderBy('t.last_msg_at', 'desc').limit(PAGE + 1)
    .select('t.*', 'u.name as unit_name', 'u.slug as unit_slug');
  const last = rows.slice(0, PAGE).map((t) => ({
    id: t.id, ref: ref(t), channel: t.channel, status: t.status, subject: t.subject, name: t.name, unit: t.unit_name || 'Visitor',
    at: t.last_msg_at, lastFrom: t.last_from, unread: t.unit_last_id > t.team_seen_id, assignee: t.assignee_id,
  }));
  return { filter, threads: last, more: rows.length > PAGE, counts: await supportCounts(), live: await liveOpen(), me: await agentOut(k, admin) };
}

async function teamThread(k, id) {
  const t = await k('sup_threads').where({ id: Number(id) || 0 }).first();
  if (!t) bad('That conversation was not found.', 404);
  return t;
}

/** One conversation, private notes included, with who asked and their unit. Marks it read for the team. */
export async function supportGet(admin, b) {
  const k = await db();
  const t = await teamThread(k, b.id);
  const [msgs, unit, earlier, admins] = await Promise.all([
    k('sup_msgs').where({ thread_id: t.id }).orderBy('id').limit(500),
    t.unit_id ? k('units').where({ id: t.unit_id }).first() : null,
    t.unit_id && t.user_id ? k('sup_threads').where({ unit_id: t.unit_id, user_id: t.user_id }).whereNot({ id: t.id }).orderBy('id', 'desc').limit(5).select('id', 'ticket_no', 'subject', 'status') : [],
    k('platform_admins').where({ status: 'active' }).orderBy('name').select('id', 'name'),
  ]);
  if (t.unit_last_id > t.team_seen_id) await k('sup_threads').where({ id: t.id }).update({ team_seen_id: t.unit_last_id });
  const address = unit ? await unitUrl(unit) : null;
  return {
    thread: {
      id: t.id, ref: ref(t), channel: t.channel, status: t.status, subject: t.subject, page: t.page || '', assignee: t.assignee_id, rating: t.rating,
      name: t.name, mobile: t.mobile || '', role: t.role_text || '', createdAt: t.created_at, solvedBy: t.solved_by || '',
    },
    unit: unit ? { id: unit.id, name: unit.name, slug: unit.slug, status: unit.status, address } : null,
    earlier: earlier.map((e) => ({ id: e.id, ref: ref(e), subject: e.subject, status: e.status })),
    msgs: msgs.map((m) => ({ id: m.id, who: m.who, author: m.author || '', body: m.body, at: m.created_at })),
    admins,
  };
}

/** A reply the unit sees, or (note: true) a private note only the team sees. */
export async function supportReply(admin, b, now = new Date()) {
  const body = cleanBody(b.body);
  const k = await db();
  const t = await teamThread(k, b.id);
  const note = !!b.note;
  const [mid] = await k('sup_msgs').insert({ thread_id: t.id, who: note ? 'note' : 'team', author: admin.name, author_id: admin.id, body, created_at: now });
  if (!note) {
    await k('sup_threads').where({ id: t.id }).update({
      status: t.status === 'solved' ? 'solved' : 'pending', last_msg_at: now, last_from: 'team', team_last_id: mid, team_seen_id: Math.max(t.team_seen_id, t.unit_last_id),
      first_reply_at: t.first_reply_at || now, assignee_id: t.assignee_id || admin.id,
    });
  }
  return supportGet(admin, { id: t.id });
}

export async function supportAssign(admin, b) {
  const k = await db();
  const t = await teamThread(k, b.id);
  const to = b.to ? Number(b.to) : null;
  if (to && !(await k('platform_admins').where({ id: to, status: 'active' }).first('id'))) bad('Choose someone from the team.');
  await k('sup_threads').where({ id: t.id }).update({ assignee_id: to });
  return supportGet(admin, { id: t.id });
}

/** A live chat that needs more time becomes a ticket (R-number), answered later. */
export async function supportToTicket(admin, b, now = new Date()) {
  const k = await db();
  const t = await teamThread(k, b.id);
  if (t.channel !== 'ticket') {
    const [sid] = await k('sup_msgs').insert({ thread_id: t.id, who: 'system', body: `${admin.name.split(' ')[0]} made this a ticket: R-${1000 + t.id}. We will reply here.`, created_at: now });
    await k('sup_threads').where({ id: t.id }).update({ channel: 'ticket', ticket_no: 1000 + t.id, team_last_id: sid });
  }
  return supportGet(admin, { id: t.id });
}

export async function supportSolve(admin, b, now = new Date()) {
  const k = await db();
  const t = await teamThread(k, b.id);
  if (t.status !== 'solved') {
    const [sid] = await k('sup_msgs').insert({ thread_id: t.id, who: 'system', body: 'Marked as solved. Write here again if you still need help.', created_at: now });
    await k('sup_threads').where({ id: t.id }).update({ status: 'solved', solved_at: now, solved_by: admin.name, team_last_id: sid });
  }
  return supportGet(admin, { id: t.id });
}

// ---------------------------------------------------------------- online / away
async function ping(k, admin, status = null, now = new Date()) {
  const row = { admin_id: admin.id, last_ping: now };
  if (status) row.status = status;
  await k('sup_agents').insert({ status: 'away', ...row }).onConflict('admin_id').merge(status ? ['last_ping', 'status'] : ['last_ping']);
}
async function agentOut(k, admin) {
  const a = await k('sup_agents').where({ admin_id: admin.id }).first();
  return { online: a?.status === 'online' };
}
export async function supportOnline(admin, b) {
  const k = await db();
  await ping(k, admin, b.online ? 'online' : 'away');
  return { me: await agentOut(k, admin), live: await liveOpen() };
}

/** Settings for the admin page, with who is online now. */
export async function supportAdmin() {
  const k = await db();
  const s = await supportSettings();
  return { ...s, hoursText: hoursText(s), online: await onlineAgents(k) };
}
