// Help articles and the help bot. The bot is plain word matching (no AI): it finds the best articles for a
// question, and if none fits, the question is noted so the team knows what to write next.
// Articles are few, so the published ones are kept in memory for 60 seconds (one query a minute at most).
import { db } from './db.js';
import { HELP_SEED } from './helpseed.js';
import { platformSetting, setPlatformSetting } from './platform.js';
import { UserError } from './util.js';

const bad = (msg, status = 400) => { throw new UserError(msg, status); };
const TTL = 60e3;
const g = globalThis;
g.__rdArts ||= { at: 0, list: null };
export function clearArticleCache() { g.__rdArts = { at: 0, list: null }; }

/** The articles that ship with Regidesk, added once (an article the team deletes stays deleted). */
async function seed(k) {
  if (await platformSetting('help_seeded')) return;
  const now = new Date();
  await k('sup_articles').insert(HELP_SEED.map((a, i) => ({ seed_key: a.key, cat: a.cat, title: a.title, body: a.body, keywords: a.keywords, status: 'published', sort: (i + 1) * 10, updated_by: 'Regidesk', updated_at: now })))
    .onConflict('seed_key').ignore();
  await setPlatformSetting('help_seeded', '1', 'Regidesk');
}

async function published() {
  if (g.__rdArts.list && Date.now() - g.__rdArts.at < TTL) return g.__rdArts.list;
  const k = await db();
  await seed(k);
  const list = await k('sup_articles').where({ status: 'published' }).orderBy('sort').limit(500)
    .select('id', 'cat', 'title', 'body', 'keywords', 'views', 'helpful');
  g.__rdArts = { at: Date.now(), list: list.map((a) => ({ ...a, words: index(a) })) };
  return g.__rdArts.list;
}

// ---------------------------------------------------------------- word matching
const STOP = new Set('a an the is are am was were be been to of in on at for from by with and or but if then so do does did done can could would should will shall may might must i me my we our you your it its this that these those there here what which who whom whose when where why how not no yes please hi hello hey thanks thank ok okay get got have has had want need help about into out up down any some all more most just only also very too than as us them they he she his her sir ji hai ka ki ke kaise kya mein'.split(' '));
// words people use → the word the articles use
const SYN = {
  login: 'sign', signin: 'sign', log: 'sign', otp: 'code', password: 'code', pin: 'code',
  gmail: 'google', shift: 'move', swap: 'move', transfer: 'move', change: 'move', moving: 'move', moved: 'move',
  reject: 'decline', refuse: 'decline', approval: 'approve', approved: 'approve', pending: 'approve', sanction: 'approve',
  user: 'person', users: 'person', officer: 'person', officers: 'person', staff: 'person', member: 'person', add: 'person', access: 'person', role: 'person', roles: 'person',
  domain: 'address', url: 'address', website: 'address', dns: 'address', cname: 'address', link: 'address',
  bills: 'bill', billing: 'bill', messing: 'bill', excel: 'bill', invoice: 'bill',
  invite: 'invitation', invites: 'invitation', invitations: 'invitation', rsvp: 'invitation', dinner: 'invitation', function: 'invitation',
  rooms: 'room', accommodation: 'room', stay: 'room', booking: 'room', bookings: 'room', book: 'room', reserve: 'room',
  band: 'module', bands: 'module', jazz: 'module', pipe: 'module', modules: 'module', greyed: 'module',
};
const stem = (w) => (w.length > 4 && w.endsWith('s') && !w.endsWith('ss') ? w.slice(0, -1) : w);
export function words(text) {
  return String(text || '').toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9\u0900-\u097f]+/)
    .filter((w) => w.length > 1 && !STOP.has(w)).map((w) => { const s = stem(w); return SYN[w] || SYN[s] || s; });
}
function index(a) {
  const m = new Map();
  const add = (text, weight) => { for (const w of words(text)) m.set(w, Math.max(m.get(w) || 0, weight)); };
  add(a.body, 1); add(a.cat, 2); add(a.keywords, 3); add(a.title, 4);
  return m;
}
/** The best articles for a question: up to 3, each scoring at least 4, matching at least half its words,
 *  and scoring at least half as much as the best one. */
export function bestArticles(list, question, max = 3) {
  const q = [...new Set(words(question))];
  if (!q.length) return [];
  return list.map((a) => {
    const hits = q.filter((w) => a.words.has(w));
    return { a, hits: hits.length, score: hits.reduce((n, w) => n + a.words.get(w), 0) };
  }).filter((x) => x.score >= 4 && x.hits * 2 >= q.length).sort((x, y) => y.score - x.score)
    .filter((x, i, all) => x.score * 2 >= all[0].score) // leave out the ones far behind the best
    .slice(0, max).map((x) => x.a);
}

const snippet = (body) => { const t = String(body).replace(/^Where to find it:[^\n]*\n+/, '').replace(/(^|\n)- /g, '$1').replace(/\n+/g, ' '); return t.length > 140 ? t.slice(0, 137).trimEnd() + '…' : t; };
const cardOut = (a) => ({ id: a.id, cat: a.cat, title: a.title, snippet: snippet(a.body) });

// ---------------------------------------------------------------- the unit side
/** The most read articles, for the Help panel's first screen. */
export async function popularArticles(max = 5) {
  const list = await published();
  return [...list].sort((x, y) => (y.views + y.helpful * 3) - (x.views + x.helpful * 3) || 0).slice(0, max).map(cardOut);
}

/** The help bot: the best articles for a question; a question with none is noted for the team. */
export async function helpAsk(unit, u, b, now = new Date()) {
  const q = String(b.q || '').trim();
  if (!q) bad('Write your question first.');
  const found = bestArticles(await published(), q);
  if (!found.length) {
    const k = await db();
    await k('sup_misses').insert({ question: q.slice(0, 300), unit_id: unit?.id || null, created_at: now });
  }
  return { articles: found.map(cardOut) };
}

export async function helpArticle(unit, u, b) {
  const a = (await published()).find((x) => x.id === Number(b.id));
  if (!a) bad('That help article was not found.', 404);
  const k = await db();
  await k('sup_articles').where({ id: a.id }).increment('views', 1);
  return { article: { id: a.id, cat: a.cat, title: a.title, body: a.body } };
}

export async function helpFeedback(unit, u, b) {
  const a = (await published()).find((x) => x.id === Number(b.id));
  if (!a) bad('That help article was not found.', 404);
  const k = await db();
  await k('sup_articles').where({ id: a.id }).increment(b.yes ? 'helpful' : 'not_helpful', 1);
  return { ok: true };
}

// ---------------------------------------------------------------- Platform admin › Support › Help articles
/** Every article with its numbers, and the last 30 days' questions that found none (most asked first). */
export async function articlesAdmin(admin, b = {}, now = new Date()) {
  const k = await db();
  await seed(k);
  const [articles, misses] = await Promise.all([
    k('sup_articles').orderBy('sort').orderBy('id').limit(500),
    k('sup_misses').where('created_at', '>=', new Date(now.getTime() - 30 * 86400e3)).orderBy('id', 'desc').limit(300).select('question', 'created_at'),
  ]);
  const seen = new Map();
  for (const m of misses) {
    const key = words(m.question).join(' ') || m.question.toLowerCase();
    const x = seen.get(key) || { question: m.question, times: 0, last: m.created_at };
    x.times += 1;
    seen.set(key, x);
  }
  return {
    articles: articles.map((a) => ({ id: a.id, cat: a.cat, title: a.title, body: a.body, keywords: a.keywords || '', status: a.status, sort: a.sort, views: a.views, helpful: a.helpful, notHelpful: a.not_helpful, updatedBy: a.updated_by || '', updatedAt: a.updated_at })),
    misses: [...seen.values()].sort((x, y) => y.times - x.times).slice(0, 20),
  };
}

export async function saveArticle(admin, b, now = new Date()) {
  const title = String(b.title || '').trim();
  const body = String(b.body || '').replace(/\r\n/g, '\n').trim();
  const cat = String(b.cat || '').trim();
  if (!title) bad('Write a title.');
  if (title.length > 160) bad('Keep the title under 160 letters.');
  if (!cat) bad('Choose or type a category.');
  if (body.length < 20) bad('Write the article: a few steps at least.');
  if (body.length > 20000) bad('That article is too long. Split it in two.');
  const row = { title, body, cat: cat.slice(0, 40), keywords: String(b.keywords || '').trim().slice(0, 400) || null, status: b.status === 'draft' ? 'draft' : 'published', updated_by: admin.name, updated_at: now };
  if (Number.isInteger(Number(b.sort)) && b.sort !== '' && b.sort != null) row.sort = Number(b.sort);
  const k = await db();
  if (b.id) {
    const n = await k('sup_articles').where({ id: Number(b.id) }).update(row);
    if (!n) bad('That help article was not found.', 404);
  } else {
    await k('sup_articles').insert({ sort: 1000, ...row });
  }
  clearArticleCache();
  return articlesAdmin(admin);
}

export async function deleteArticle(admin, b) {
  const k = await db();
  const n = await k('sup_articles').where({ id: Number(b.id) || 0 }).del();
  if (!n) bad('That help article was not found.', 404);
  clearArticleCache();
  return articlesAdmin(admin);
}

export async function clearMisses(admin) {
  const k = await db();
  await k('sup_misses').del();
  return articlesAdmin(admin);
}
