// Database changes, applied in name order on start. Rules:
// - Only ADD migrations. Never edit or remove one that has shipped.
// - Only add tables, columns and indexes. Removing or narrowing anything needs Mak's OK first.
// - Every unit-owned table has unit_id, and its indexes and unique rules start with unit_id.
// - Each migration checks before it changes anything, so running it twice is safe.

export const migrations = {
  '001_platform': {
    async up(k) {
      // Platform-wide settings, e.g. domain (the platform's web address, changeable in Platform admin)
      if (!(await k.schema.hasTable('platform_settings'))) {
        await k.schema.createTable('platform_settings', (t) => {
          t.string('key', 60).primary();
          t.text('value', 'mediumtext');
          t.dateTime('updated_at').notNullable().defaultTo(k.fn.now());
          t.string('updated_by', 160);
        });
      }
      if (!(await k.schema.hasTable('units'))) {
        await k.schema.createTable('units', (t) => {
          t.increments('id');
          t.string('slug', 30).notNullable().unique(); // the sub-address: <slug>.<platform domain>
          t.string('name', 120).notNullable(); // e.g. 21 Sikh
          t.string('short_name', 30);
          t.string('status', 10).notNullable().defaultTo('setup'); // setup | pending | live | suspended
          t.string('tint', 9); // the unit's colour, #RRGGBB
          t.string('wa_mode', 8).notNullable().defaultTo('shared'); // shared (platform number) | own
          t.string('suspended_reason', 300);
          t.dateTime('created_at').notNullable().defaultTo(k.fn.now());
          t.dateTime('approved_at');
          t.string('approved_by', 160);
          t.index(['status']);
        });
      }
      // A unit's own domains (e.g. book.21sikh.in). Sub-addresses (<slug>.<platform domain>) are not stored:
      // they follow the slug and the current platform domain.
      if (!(await k.schema.hasTable('unit_domains'))) {
        await k.schema.createTable('unit_domains', (t) => {
          t.increments('id');
          t.integer('unit_id').unsigned().notNullable().references('units.id').onDelete('CASCADE');
          t.string('host', 253).notNullable().unique();
          t.string('kind', 8).notNullable().defaultTo('custom'); // custom (kept open for later kinds)
          t.boolean('is_primary').notNullable().defaultTo(false);
          t.string('verify_token', 40);
          t.dateTime('verified_at');
          t.dateTime('created_at').notNullable().defaultTo(k.fn.now());
          t.index(['unit_id']);
        });
      }
      if (!(await k.schema.hasTable('unit_settings'))) {
        await k.schema.createTable('unit_settings', (t) => {
          t.integer('unit_id').unsigned().notNullable().references('units.id').onDelete('CASCADE');
          t.string('key', 60).notNullable();
          t.text('value', 'mediumtext');
          t.dateTime('updated_at').notNullable().defaultTo(k.fn.now());
          t.primary(['unit_id', 'key']);
        });
      }
      // People who run the platform itself (approve, suspend and restore units)
      if (!(await k.schema.hasTable('platform_admins'))) {
        await k.schema.createTable('platform_admins', (t) => {
          t.increments('id');
          t.string('name', 120).notNullable();
          t.string('mobile', 10).notNullable().unique(); // 10 digits
          t.string('status', 10).notNullable().defaultTo('active'); // active | removed
          t.dateTime('created_at').notNullable().defaultTo(k.fn.now());
        });
      }
      // A unit being registered: the wizard's answers are kept here until the unit is created
      if (!(await k.schema.hasTable('unit_signups'))) {
        await k.schema.createTable('unit_signups', (t) => {
          t.increments('id');
          t.string('mobile', 10).notNullable();
          t.string('code_hash', 64);
          t.integer('tries').unsigned().notNullable().defaultTo(0);
          t.text('data', 'mediumtext'); // JSON: the wizard's answers so far
          t.integer('unit_id').unsigned();
          t.dateTime('created_at').notNullable().defaultTo(k.fn.now());
          t.dateTime('expires_at').notNullable();
          t.index(['mobile', 'created_at']);
        });
      }
    },
    async down() {},
  },
};
