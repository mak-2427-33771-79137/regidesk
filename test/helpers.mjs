// Tests run against a real MySQL database named in DB_NAME (CI starts one; see .github/workflows/ci.yml).
// Every test file starts from empty tables.
import { db, closeDb } from '../lib/db.js';
import { clearPlatformCache } from '../lib/platform.js';
import { clearHostCache } from '../lib/unit.js';
import { clearUnitSettingsCache } from '../lib/settings.js';

export async function freshDb() {
  if (!/test/.test(process.env.DB_NAME || '')) throw new Error('Tests empty the database: DB_NAME must contain "test".');
  const k = await db();
  const [rows] = await k.raw('show tables');
  await k.raw('set foreign_key_checks = 0');
  for (const r of rows) await k.schema.dropTableIfExists(Object.values(r)[0]);
  await k.raw('set foreign_key_checks = 1');
  await closeDb();
  clearPlatformCache();
  clearHostCache();
  clearUnitSettingsCache();
  return db();
}

export { closeDb };
