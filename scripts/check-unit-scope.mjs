// Fails if any code queries a unit-owned table directly instead of through bk() / bkInsert() in lib/unit.js.
// Unit-owned tables are named bk_* (booking) or unit_* (per-unit records).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const SKIP = new Set(['node_modules', '.next', '.git', 'test', 'scripts']);
const ALLOWED = new Set(['lib/unit.js', 'lib/schema.js']);
const BAD = /\b(?:k|knex|trx|db)\s*\(\s*['"`](bk_[a-z_]+|unit_(?!domains\b|signups\b)[a-z_]+)/g;
// unit_domains and unit_signups are looked up by host / mobile before a unit is known, so they are allowed.

const problems = [];
function walk(dir) {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) { walk(p); continue; }
    if (!/\.(m?js|jsx)$/.test(name)) continue;
    const rel = relative(root, p);
    if (ALLOWED.has(rel)) continue;
    const src = readFileSync(p, 'utf8');
    for (const m of src.matchAll(BAD)) {
      const line = src.slice(0, m.index).split('\n').length;
      problems.push(`${rel}:${line}  ${m[1]} is queried directly. Use bk(k, '${m[1]}', unit) or bkInsert() from lib/unit.js.`);
    }
  }
}
walk(root);
if (problems.length) {
  console.error('Unit scope check failed:\n' + problems.join('\n'));
  process.exit(1);
}
console.log('Unit scope check passed.');
