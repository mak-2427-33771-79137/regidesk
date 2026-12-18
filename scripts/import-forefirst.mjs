#!/usr/bin/env node
// One-time import of Forefirst Booking (forefirst.org) into regidesk as a new unit. See lib/importff.js.
// Reads the Forefirst database (never writes to it) and writes to the regidesk database.
//
//   Source (Forefirst):  SRC_DB_HOST (default 127.0.0.1), SRC_DB_PORT, SRC_DB_NAME, SRC_DB_USER, SRC_DB_PASSWORD
//   Target (regidesk):   the usual DB_HOST, DB_NAME, DB_USER, DB_PASSWORD (or DATABASE_URL)
//
//   node scripts/import-forefirst.mjs                      dry run: shows what would be imported, changes nothing
//   node scripts/import-forefirst.mjs --commit             imports, as unit "forefirst" (status: setting up)
//   options: --slug forefirst  --name "Forefirst"  --domain forefirst.org
import knexLib from 'knex';
import { db, closeDb } from '../lib/db.js';
import { importForefirst } from '../lib/importff.js';

const arg = (name, dflt = '') => { const i = process.argv.indexOf(`--${name}`); return i > 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[i + 1] : dflt; };
const commit = process.argv.includes('--commit');
const env = process.env;
if (!env.SRC_DB_NAME || !env.SRC_DB_USER) { console.error('Set SRC_DB_NAME, SRC_DB_USER and SRC_DB_PASSWORD for the Forefirst database.'); process.exit(2); }
if (env.SRC_DB_NAME === env.DB_NAME && (env.SRC_DB_HOST || '127.0.0.1') === (env.DB_HOST || '127.0.0.1')) { console.error('The source and the target are the same database. Stopping.'); process.exit(2); }

const srcK = knexLib({
  client: 'mysql2',
  connection: { host: env.SRC_DB_HOST || '127.0.0.1', port: Number(env.SRC_DB_PORT || 3306), user: env.SRC_DB_USER, password: env.SRC_DB_PASSWORD, database: env.SRC_DB_NAME, timezone: 'Z', charset: 'utf8mb4' },
  pool: { min: 0, max: 2 },
});
const src = {
  rows: async (table) => ((await srcK.schema.hasTable(table)) ? srcK(table).select('*').orderBy('id') : []),
  setting: async (key) => ((await srcK.schema.hasTable('settings')) ? (await srcK('settings').where({ key }).first())?.value ?? null : null),
};

try {
  const r = await importForefirst({
    src, dst: await db(), slug: arg('slug', 'forefirst'), name: arg('name', 'Forefirst'), domain: arg('domain'), dryRun: !commit,
    log: (line) => console.log(`  ${line}`),
  });
  console.log(r.dryRun
    ? '\nDry run: nothing was written. Run again with --commit to import.'
    : `\nImported as unit ${r.unitId} (status: setting up). Make it live in Platform admin when it has been checked.`);
} catch (e) {
  console.error(`\nNot imported: ${e.message}`);
  process.exitCode = 1;
} finally {
  await srcK.destroy();
  await closeDb();
}
