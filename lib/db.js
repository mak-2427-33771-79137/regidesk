// Database access (MySQL / MariaDB via knex). Tables are created on first use from lib/schema.js,
// so a fresh Hostinger database needs no SSH and no manual SQL.
import knexLib from 'knex';
import { migrations } from './schema.js';

const g = globalThis;

export function connectionFromEnv(env = process.env) {
  let c;
  if (env.DATABASE_URL) {
    const u = new URL(env.DATABASE_URL);
    c = { host: u.hostname, port: Number(u.port || 3306), user: decodeURIComponent(u.username), password: decodeURIComponent(u.password), database: u.pathname.replace(/^\//, '') };
  } else {
    // 127.0.0.1, not localhost: on Hostinger localhost can resolve to ::1, which the database user may not have
    c = { host: env.DB_HOST || '127.0.0.1', port: Number(env.DB_PORT || 3306), user: env.DB_USER, password: env.DB_PASSWORD, database: env.DB_NAME };
  }
  // Hostinger's DATABASE_URL may say localhost, which Node can resolve to ::1 (IPv6); the database user
  // is usually allowed only on 127.0.0.1, so use that.
  if (String(c.host).toLowerCase() === 'localhost') c.host = '127.0.0.1';
  c = { ...c, timezone: 'Z', charset: 'utf8mb4', dateStrings: false };
  // The server's RSA key may be fetched only when the database is on the same machine
  if (['127.0.0.1', 'localhost', '::1'].includes(String(c.host).toLowerCase())) c.allowPublicKeyRetrieval = true;
  if (env.DB_SOCKET) { c.socketPath = env.DB_SOCKET; delete c.host; delete c.port; }
  return c;
}

class MigrationSource {
  getMigrations() { return Promise.resolve(Object.keys(migrations).sort()); }
  getMigrationName(m) { return m; }
  getMigration(m) { return migrations[m]; }
}

export async function migrate(k) {
  return k.migrate.latest({ migrationSource: new MigrationSource(), tableName: 'rd_migrations' });
}

/** The shared connection, with every migration applied. */
export async function db() {
  if (!g.__rdKnex) {
    g.__rdKnex = knexLib({
      client: 'mysql2',
      connection: connectionFromEnv(),
      pool: { min: Number(process.env.DB_POOL_MIN ?? 1), max: Number(process.env.DB_POOL || 8), idleTimeoutMillis: 60000 },
    });
  }
  if (!g.__rdReady) g.__rdReady = migrate(g.__rdKnex).catch((e) => { g.__rdReady = null; throw e; });
  await g.__rdReady;
  return g.__rdKnex;
}

/** Close the shared connection (tests and scripts). */
export async function closeDb() {
  if (g.__rdKnex) await g.__rdKnex.destroy();
  g.__rdKnex = null;
  g.__rdReady = null;
}
