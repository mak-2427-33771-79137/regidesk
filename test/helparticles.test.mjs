import { test, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { freshDb, closeDb } from './helpers.mjs';
import { HELP_SEED } from '../lib/helpseed.js';
import {
  clearArticleCache, words, popularArticles, helpAsk, helpArticle, helpFeedback,
  articlesAdmin, saveArticle, deleteArticle, clearMisses,
} from '../lib/helparticles.js';
import { helpState } from '../lib/support.js';

after(closeDb);
let k, A, mak;

beforeEach(async () => {
  k = await freshDb();
  clearArticleCache();
  const [a] = await k('units').insert({ slug: '21sikh', name: '21 Sikh', status: 'live' });
  A = await k('units').where({ id: a }).first();
  const [m] = await k('platform_admins').insert({ name: 'Mak', mobile: '9800000001' });
  mak = await k('platform_admins').where({ id: m }).first();
});

const titles = (r) => r.articles.map((a) => a.title);

test('words: stop words go, synonyms and plurals fold', () => {
  assert.deepEqual(words('How do I shift a booking to another room?'), ['move', 'room', 'another', 'room']);
  assert.deepEqual(words('OTP not coming'), ['code', 'coming']);
  assert.deepEqual(words('officers bills'), ['person', 'bill']);
});

test('the starter articles are added once, and the help bot finds the right one', async () => {
  const pop = await popularArticles();
  assert.equal(pop.length, 5);
  assert.equal((await articlesAdmin(mak)).articles.length, HELP_SEED.length);
  assert.equal(titles(await helpAsk(A, null, { q: 'How do I shift a guest to another room?' }))[0], 'Move a booking to another room');
  assert.equal(titles(await helpAsk(A, null, { q: 'otp code not coming on whatsapp' }))[0], 'Sign in with your WhatsApp code');
  assert.equal(titles(await helpAsk(A, null, { q: 'monthly mess bill excel' }))[0], 'Make the monthly mess bills and send them on WhatsApp');
  assert.equal(titles(await helpAsk(A, null, { q: 'how to set up our own domain' }))[0], 'Use your unit’s own web address');
  assert.ok(titles(await helpAsk(A, null, { q: 'Raising Day dinner invitations' })).includes('Invite guests to a mess function'));
  await assert.rejects(helpAsk(A, null, { q: ' ' }), /Write your question/);
});

test('a question with no article is noted for the team, most asked first', async () => {
  assert.deepEqual((await helpAsk(A, null, { q: 'band fee receipt print' })).articles, []);
  await helpAsk(A, null, { q: 'Band fee receipt print?' });
  await helpAsk(A, null, { q: 'change unit crest' });
  const { misses } = await articlesAdmin(mak);
  assert.equal(misses[0].times, 2);
  assert.match(misses[0].question, /band fee receipt/i);
  assert.equal(misses.length, 2);
  assert.equal((await clearMisses(mak)).misses.length, 0);
});

test('reading an article counts a view; feedback counts too; drafts are hidden', async () => {
  const [first] = await popularArticles();
  const r = await helpArticle(A, null, { id: first.id });
  assert.equal(r.article.title, first.title);
  await helpFeedback(A, null, { id: first.id, yes: true });
  await helpFeedback(A, null, { id: first.id, yes: false });
  const a = (await articlesAdmin(mak)).articles.find((x) => x.id === first.id);
  assert.deepEqual([a.views, a.helpful, a.notHelpful], [1, 1, 1]);
  await saveArticle(mak, { id: first.id, title: a.title, cat: a.cat, body: a.body, status: 'draft' });
  await assert.rejects(helpArticle(A, null, { id: first.id }), /not found/);
});

test('the team writes, changes and deletes articles; deleted starters stay deleted', async () => {
  await assert.rejects(saveArticle(mak, { title: '', cat: 'Bands', body: 'x'.repeat(30) }), /title/);
  await assert.rejects(saveArticle(mak, { title: 'Print a band fee receipt', cat: '', body: 'x'.repeat(30) }), /category/);
  await assert.rejects(saveArticle(mak, { title: 'Print a band fee receipt', cat: 'Bands', body: 'short' }), /few steps/);
  let r = await saveArticle(mak, { title: 'Print a band fee receipt', cat: 'Bands', body: 'Where to find it: Bands › Payments.\n\n- Open the payment and tap Print.', keywords: 'receipt, print' });
  const mine = r.articles.find((a) => a.title === 'Print a band fee receipt');
  assert.equal(mine.updatedBy, 'Mak');
  assert.equal(titles(await helpAsk(A, null, { q: 'band fee receipt print' }))[0], 'Print a band fee receipt', 'found at once: the cache is cleared on save');
  const n = r.articles.length;
  r = await deleteArticle(mak, { id: mine.id });
  assert.equal(r.articles.length, n - 1);
  for (const a of r.articles) await deleteArticle(mak, { id: a.id });
  clearArticleCache();
  assert.equal((await articlesAdmin(mak)).articles.length, 0, 'not added again');
});

test('the Help panel opens with the popular articles', async () => {
  const [u] = await k('bk_users').insert({ unit_id: A.id, rank: 'Maj', name: 'K', mobile: '9811111112', role: 'officer', status: 'active' });
  const st = await helpState(A, { id: u, unit_id: A.id });
  assert.equal(st.popular.length, 5);
  assert.ok(st.popular[0].snippet.length > 10);
});
