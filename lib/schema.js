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

  // Booking tables, copied from Forefirst Booking (kainlee, after its migration 060) with the unit built in.
  // Left out: kainlee-only links (officer_id, kl_user_id) and the bk_cleared_* archive tables.
  '002_booking': {
    async up(k) {
      const make = async (name, fn) => { if (!(await k.schema.hasTable(name))) await k.schema.createTable(name, fn); };
      const unit = (t) => t.integer('unit_id').unsigned().notNullable().references('units.id');

      await make('bk_users', (t) => {
        t.increments('id');
        unit(t);
        t.string('rank', 30);
        t.string('name', 120).notNullable();
        t.string('mobile', 10).notNullable(); // 10 digits
        t.string('role', 12).notNullable().defaultTo('officer'); // officer | mess | approver | viewer | jazz | pipe | pri | bandnco
        t.string('approver_kind', 8); // co | 2ic | super | other (approvers only)
        t.string('status', 10).notNullable().defaultTo('active'); // active | pending | removed | refused
        t.dateTime('requested_at');
        t.dateTime('created_at').notNullable().defaultTo(k.fn.now());
        t.dateTime('last_seen_at');
        t.string('removed_by', 10);
        t.string('google_sub', 64);
        t.string('google_email', 160);
        t.unique(['unit_id', 'mobile']); // one person per mobile in each unit; the same mobile can be in two units
        t.unique(['unit_id', 'google_sub']);
        t.index(['unit_id', 'status', 'role']);
      });

      await make('bk_sessions', (t) => {
        t.increments('id');
        unit(t);
        t.integer('user_id').unsigned().notNullable();
        t.string('token_hash', 64).notNullable().unique(); // random, so unique across all units
        t.string('device', 160);
        t.dateTime('created_at').notNullable();
        t.dateTime('last_seen_at');
        t.dateTime('expires_at').notNullable();
        t.index(['unit_id', 'user_id']);
      });

      await make('bk_otps', (t) => {
        unit(t);
        t.string('mobile', 10).notNullable();
        t.string('code_hash', 64);
        t.dateTime('expires_at');
        t.integer('tries').notNullable().defaultTo(0);
        t.integer('sent').notNullable().defaultTo(0);
        t.dateTime('window_at');
        t.primary(['unit_id', 'mobile']);
      });

      await make('bk_rooms', (t) => {
        t.increments('id');
        unit(t);
        t.string('name', 40).notNullable();
        t.string('grp', 20).notNullable().defaultTo('Main');
        t.string('note', 120);
        t.boolean('reserve').notNullable().defaultTo(false); // reserve room: only the CO approves
        t.string('default_in', 5).notNullable().defaultTo('12:00');
        t.string('default_out', 5).notNullable().defaultTo('10:00');
        t.boolean('active').notNullable().defaultTo(true);
        t.integer('sort').notNullable().defaultTo(0);
        t.string('tint', 10);
        t.unique(['unit_id', 'name']);
      });

      await make('bk_room_access', (t) => {
        t.increments('id');
        unit(t);
        t.integer('user_id').unsigned().notNullable();
        t.string('perms', 120).notNullable();
        t.date('until');
        t.string('given_by', 160);
        t.dateTime('given_at').notNullable();
        t.dateTime('updated_at');
        t.string('band_perms', 120);
        t.date('band_until');
        t.unique(['unit_id', 'user_id']);
      });

      await make('bk_bookings', (t) => {
        t.increments('id');
        unit(t);
        t.integer('room_id').unsigned();
        t.string('kind', 8).notNullable().defaultTo('guest');
        t.string('status', 10).notNullable().defaultTo('requested');
        t.string('guest_rank', 30);
        t.string('guest_name', 160);
        t.string('unit', 80); // the guest's own unit, as typed
        t.string('guest_mobile', 10);
        t.integer('guests').notNullable().defaultTo(1);
        t.string('meal', 20);
        t.string('through_text', 160);
        t.string('special', 300);
        t.dateTime('start_at').notNullable();
        t.dateTime('end_at').notNullable();
        t.boolean('in_known').notNullable().defaultTo(true);
        t.boolean('out_known').notNullable().defaultTo(true);
        t.integer('requested_by').unsigned();
        t.string('requested_name', 160);
        t.integer('decided_by').unsigned();
        t.string('decided_name', 160);
        t.dateTime('decided_at');
        t.string('reason', 200);
        t.dateTime('arrived_at');
        t.dateTime('departed_at');
        t.dateTime('bill_paid_at');
        t.dateTime('wa_due_at');
        t.dateTime('wa_sent_at');
        t.string('wa_status', 20);
        t.string('wa_error', 300);
        t.string('token', 24).unique(); // the guest's own page: random, so unique across all units
        t.string('source', 10).notNullable().defaultTo('app');
        t.dateTime('created_at').notNullable();
        t.dateTime('updated_at');
        t.integer('bill_amount').unsigned();
        t.string('bill_status', 10);
        t.string('bill_mode', 20);
        t.string('bill_note', 120);
        t.string('bill_by', 160);
        t.dateTime('bill_at');
        t.string('ref_name', 80);
        t.string('ref_mobile', 10);
        t.string('changed_name', 160);
        t.dateTime('changed_at');
        t.string('changed_what', 120);
        t.dateTime('eta_asked_at');
        t.dateTime('outside_sent_at');
        t.string('split_group', 24);
        t.string('overlap_note', 200);
        t.string('overlap_by', 120);
        t.dateTime('overlap_at');
        t.string('overlap_ok_by', 120);
        t.dateTime('overlap_ok_at');
        t.boolean('vip').notNullable().defaultTo(false);
        t.boolean('vip_skip_remind').notNullable().defaultTo(false);
        t.string('arrived_by', 160);
        t.string('departed_by', 160);
        t.dateTime('planned_end_at');
        t.index(['unit_id', 'room_id', 'start_at', 'end_at']); // the calendar
        t.index(['unit_id', 'status', 'start_at']); // approvals, arrivals
        t.index(['unit_id', 'end_at']);
        t.index(['unit_id', 'split_group']);
        t.index(['unit_id', 'requested_by', 'start_at']); // "my bookings"
        t.index(['wa_due_at']); // the WhatsApp worker, across units
      });

      await make('bk_bands', (t) => {
        t.increments('id');
        unit(t);
        t.string('band', 6).notNullable();
        t.string('status', 10).notNullable().defaultTo('requested');
        t.string('occasion', 160).notNullable();
        t.dateTime('start_at').notNullable();
        t.dateTime('end_at').notNullable();
        t.dateTime('report_at');
        t.string('venue', 200);
        t.string('venue_map', 500);
        t.string('dress', 60);
        t.string('contact_name', 80);
        t.string('contact_mobile', 10);
        t.integer('requested_by').unsigned();
        t.string('requested_name', 160);
        t.integer('decided_by').unsigned();
        t.string('decided_name', 160);
        t.dateTime('decided_at');
        t.string('reason', 200);
        t.dateTime('created_at').notNullable();
        t.string('ref_name', 80);
        t.string('ref_mobile', 10);
        t.string('changed_name', 160);
        t.dateTime('changed_at');
        t.string('category', 8);
        t.boolean('time_tbc').notNullable().defaultTo(false);
        // advance payment
        t.string('pay_token', 24).unique(); // random, so unique across all units
        t.string('pay_status', 12);
        t.integer('pay_amount').unsigned();
        t.dateTime('pay_asked_at');
        t.string('pay_error', 300);
        t.string('pay_file', 80);
        t.boolean('pay_file_gone').notNullable().defaultTo(false);
        t.string('pay_ref', 60);
        t.dateTime('pay_uploaded_at');
        t.dateTime('pay_ok_due_at');
        t.dateTime('pay_ok_sent_at');
        t.string('pay_checked_by', 160);
        t.dateTime('pay_checked_at');
        t.integer('pay_credit_amount');
        t.date('pay_credit_day');
        t.string('pay_utr', 40);
        t.string('pay_check_note', 200);
        // hours played
        t.tinyint('hours').unsigned();
        t.string('hours_by', 160);
        t.dateTime('hours_at');
        t.dateTime('hours_asked_at');
        t.dateTime('hours_rem1_at');
        t.dateTime('hours_rem2_at');
        t.dateTime('hours_call_at');
        t.tinyint('extra_hours').unsigned().notNullable().defaultTo(0);
        t.string('perf_hours', 120);
        t.string('perf_by', 120);
        t.dateTime('perf_at');
        t.string('perf_auto', 60);
        t.dateTime('perf_rem1_at');
        t.dateTime('perf_rem2_at');
        // balance
        t.string('bal_status', 12);
        t.integer('bal_amount');
        t.string('bal_file', 80);
        t.boolean('bal_file_gone').notNullable().defaultTo(false);
        t.string('bal_ref', 60);
        t.dateTime('bal_asked_at');
        t.integer('bal_ask_count').notNullable().defaultTo(0);
        t.dateTime('bal_uploaded_at');
        t.string('bal_checked_by', 160);
        t.dateTime('bal_checked_at');
        t.string('bal_note', 200);
        t.string('full_ok_by', 160);
        t.dateTime('full_ok_at');
        t.integer('full_ok_total');
        t.integer('full_ok_paid');
        t.boolean('nocharge').notNullable().defaultTo(false);
        t.string('nocharge_note', 200);
        t.string('nocharge_by', 120);
        t.dateTime('nocharge_at');
        t.integer('refund_amount').unsigned().notNullable().defaultTo(0);
        t.index(['unit_id', 'band', 'start_at']);
        t.index(['unit_id', 'status', 'start_at']);
      });

      await make('bk_band_pays', (t) => {
        t.increments('id');
        unit(t);
        t.integer('band_id').unsigned().notNullable();
        t.string('kind', 10).notNullable();
        t.string('applied', 10);
        t.string('mode', 10).notNullable();
        t.integer('amount').unsigned().notNullable();
        t.date('day');
        t.string('ref', 60);
        t.string('bank', 60);
        t.string('received_by', 120);
        t.string('receipt', 40);
        t.string('status', 10).notNullable();
        t.string('note', 200);
        t.text('files');
        t.string('by_name', 120).notNullable();
        t.dateTime('created_at').notNullable();
        t.string('cleared_by', 120);
        t.dateTime('cleared_at');
        t.index(['unit_id', 'band_id']);
      });

      await make('bk_places', (t) => {
        t.increments('id');
        unit(t);
        t.string('name', 200).notNullable();
        t.string('map_url', 500);
        t.integer('uses').unsigned().notNullable().defaultTo(0);
        t.string('created_by', 160);
        t.dateTime('created_at').notNullable();
        t.dateTime('updated_at').notNullable();
        t.unique(['unit_id', 'name']);
      });

      await make('bk_drafts', (t) => {
        t.increments('id');
        unit(t);
        t.integer('user_id').unsigned().notNullable();
        t.string('kind', 6).notNullable();
        t.text('data').notNullable();
        t.string('title', 200);
        t.dateTime('updated_at').notNullable();
        t.index(['unit_id', 'user_id']);
      });

      await make('bk_log', (t) => {
        t.increments('id');
        unit(t);
        t.string('who', 160);
        t.string('action', 40).notNullable();
        t.string('details', 600);
        t.integer('booking_id').unsigned();
        t.text('undo');
        t.dateTime('at').notNullable();
        t.index(['unit_id', 'booking_id']);
        t.index(['unit_id', 'at']);
      });

      await make('bk_push', (t) => {
        t.increments('id');
        unit(t);
        t.integer('user_id').unsigned().notNullable();
        t.string('endpoint', 700).notNullable();
        t.string('p256dh', 200).notNullable();
        t.string('auth', 100).notNullable();
        t.string('app', 10).notNullable().defaultTo('booking');
        t.dateTime('created_at').notNullable();
        t.index(['unit_id', 'user_id']);
      });

      await make('bk_wa', (t) => {
        t.increments('id');
        unit(t);
        t.string('provider', 12).notNullable();
        t.string('msg_id', 120);
        t.string('wa_id', 160);
        t.string('tpl', 20).notNullable();
        t.string('mobile', 10).notNullable();
        t.integer('booking_id').unsigned();
        t.string('status', 20).notNullable();
        t.string('reason', 400);
        t.string('detail', 400);
        t.string('dir', 3).notNullable().defaultTo('out'); // out (sent) | in (received)
        t.text('body');
        t.string('name', 120);
        t.string('sent_by', 160);
        t.text('args');
        t.dateTime('read_at');
        t.dateTime('created_at').notNullable();
        t.dateTime('updated_at');
        t.index(['msg_id']); // delivery reports arrive before the unit is known
        t.index(['wa_id']);
        t.index(['unit_id', 'mobile', 'id']); // the inbox
        t.index(['mobile', 'created_at']); // a reply on the shared number: which unit wrote to this mobile last
        t.index(['unit_id', 'created_at']);
      });
    },
    async down() {},
  },
  // Platform admins sign in with a WhatsApp code on the platform's own address (/admin).
  // Not unit-owned: these belong to the platform, not to any unit.
  '003_platform_sign_in': {
    async up(k) {
      if (!(await k.schema.hasTable('platform_otps'))) {
        await k.schema.createTable('platform_otps', (t) => {
          t.string('mobile', 10).primary();
          t.string('code_hash', 64);
          t.dateTime('expires_at');
          t.integer('tries').unsigned().notNullable().defaultTo(0);
          t.integer('sent').unsigned().notNullable().defaultTo(0);
          t.dateTime('window_at');
        });
      }
      if (!(await k.schema.hasTable('platform_sessions'))) {
        await k.schema.createTable('platform_sessions', (t) => {
          t.increments('id');
          t.integer('admin_id').unsigned().notNullable().references('platform_admins.id').onDelete('CASCADE');
          t.string('token_hash', 64).notNullable().unique();
          t.string('device', 160);
          t.dateTime('created_at').notNullable();
          t.dateTime('last_seen_at');
          t.dateTime('expires_at').notNullable();
          t.index(['admin_id']);
        });
      }
      // a unit's request to go live, and the platform's note when it is sent back or paused
      if (!(await k.schema.hasColumn('units', 'asked_live_at'))) {
        await k.schema.alterTable('units', (t) => { t.dateTime('asked_live_at'); t.index(['status', 'id']); });
      }
    },
    async down() {},
  },
  // "My band bookings" without reading the unit's whole band list
  '004_band_mine': {
    async up(k) {
      const [rows] = await k.raw("show index from bk_bands where Key_name = 'bk_bands_unit_id_requested_by_start_at_index'");
      if (!rows.length) await k.schema.alterTable('bk_bands', (t) => { t.index(['unit_id', 'requested_by', 'start_at']); });
    },
    async down() {},
  },
  // band payments: a UTR is looked up without spaces, dashes or slashes, so it is kept that way too (indexed)
  '005_band_pay_ref': {
    async up(k) {
      if (!(await k.schema.hasColumn('bk_band_pays', 'ref_norm'))) {
        await k.schema.alterTable('bk_band_pays', (t) => { t.string('ref_norm', 60); t.index(['unit_id', 'ref_norm']); });
      }
    },
    async down() {},
  },
  // own addresses verified but not yet the main one, for the platform admin (no scan of unit_domains)
  '006_domains_to_connect': {
    async up(k) {
      const [rows] = await k.raw("show index from unit_domains where Key_name = 'unit_domains_verified_at_index'");
      if (!rows.length) await k.schema.alterTable('unit_domains', (t) => { t.index(['verified_at']); });
    },
    async down() {},
  },
  // payment screenshots erased after 60 days (lib/cleanup.js), found per unit without a scan
  '007_band_shots_age': {
    async up(k) {
      const [rows] = await k.raw("show index from bk_bands where Key_name = 'bk_bands_unit_id_pay_uploaded_at_index'");
      if (!rows.length) await k.schema.alterTable('bk_bands', (t) => { t.index(['unit_id', 'pay_uploaded_at']); t.index(['unit_id', 'bal_uploaded_at']); });
    },
    async down() {},
  },
  // guest bills per stay: the bill as made (rent, meals by day, extras), so later rate changes leave it as it was
  '008_guest_bill': {
    async up(k) {
      if (!(await k.schema.hasColumn('bk_bookings', 'bill_lines'))) {
        await k.schema.alterTable('bk_bookings', (t) => { t.text('bill_lines'); });
      }
    },
    async down() {},
  },
  // officers' monthly mess bills: one a month for each officer
  '009_mess_bills': {
    async up(k) {
      if (await k.schema.hasTable('bk_mess_bills')) return;
      await k.schema.createTable('bk_mess_bills', (t) => {
        t.increments('id');
        t.integer('unit_id').unsigned().notNullable().references('units.id');
        t.integer('user_id').unsigned().notNullable();
        t.string('month', 7).notNullable(); // 2026-12
        t.string('who', 160).notNullable(); // rank and name when the bill was made
        t.integer('days').unsigned().notNullable(); // days in the month
        t.text('away'); // JSON: the days the officer did not dine in
        t.integer('daily').unsigned().notNullable().defaultTo(0); // the messing rate the bill was made with
        t.text('subs'); // JSON [{ name, amount }]
        t.text('extras'); // JSON [{ name, amount }]
        t.integer('brought').unsigned().notNullable().defaultTo(0); // last month's bill not paid
        t.integer('total').unsigned().notNullable().defaultTo(0);
        t.string('status', 8).notNullable().defaultTo('draft'); // draft | sent | paid
        t.string('mode', 12);
        t.dateTime('sent_at');
        t.dateTime('paid_at');
        t.string('paid_by', 160);
        t.string('made_by', 160);
        t.dateTime('made_at').notNullable();
        t.string('changed_by', 160);
        t.dateTime('updated_at');
        t.unique(['unit_id', 'user_id', 'month']);
        t.index(['unit_id', 'month']);
      });
    },
    async down() {},
  },
  // invitations to a mess function (dinner, Raising Day): the invitation and its guests, each with a link to reply
  '010_invites': {
    async up(k) {
      if (!(await k.schema.hasTable('bk_invites'))) {
        await k.schema.createTable('bk_invites', (t) => {
          t.increments('id');
          t.integer('unit_id').unsigned().notNullable().references('units.id');
          t.string('title', 120).notNullable();
          t.dateTime('starts_at').notNullable();
          t.string('venue', 120);
          t.string('dress', 80);
          t.string('host_line', 300);
          t.string('reply_by', 10); // IST day; replies close at its end
          t.boolean('offer_room').notNullable().defaultTo(false); // outstation guests may ask for a guest room
          t.boolean('officers_add').notNullable().defaultTo(false); // officers may add their own guests
          t.string('status', 10).notNullable().defaultTo('open'); // open | cancelled
          t.integer('made_by').unsigned();
          t.string('made_name', 160);
          t.dateTime('created_at').notNullable();
          t.dateTime('updated_at');
          t.index(['unit_id', 'starts_at']);
        });
      }
      if (!(await k.schema.hasTable('bk_invitees'))) {
        await k.schema.createTable('bk_invitees', (t) => {
          t.increments('id');
          t.integer('unit_id').unsigned().notNullable().references('units.id');
          t.integer('invite_id').unsigned().notNullable();
          t.string('name', 160).notNullable();
          t.string('mobile', 10);
          t.integer('people').unsigned().notNullable().defaultTo(1); // how many are invited, the guest included
          t.string('token', 24).notNullable().unique(); // the guest's own link: random, so unique across all units
          t.dateTime('sent_at');
          t.string('sent_name', 160);
          t.string('reply', 4); // yes | no | null (no reply yet)
          t.integer('coming').unsigned().notNullable().defaultTo(0);
          t.string('note', 300);
          t.string('room_in', 10); // a guest room asked for: IST days
          t.string('room_out', 10);
          t.integer('booking_id').unsigned(); // the request in Approvals
          t.dateTime('replied_at');
          t.string('replied_name', 160); // empty: the guest replied on the link; else who marked it
          t.integer('added_by').unsigned();
          t.string('added_name', 160);
          t.dateTime('created_at').notNullable();
          t.dateTime('updated_at');
          t.index(['unit_id', 'invite_id', 'name']);
        });
      }
    },
    async down() {},
  },
  // Help chat and support: a person in a unit (or later a visitor) asks, the Regidesk team answers in
  // Platform admin › Support. Not unit-owned: the team's inbox reads across units. Each thread keeps its
  // unit_id, and the unit side always reads by (unit_id, user_id), so a unit never sees another's.
  '012_support': {
    async up(k) {
      if (!(await k.schema.hasTable('sup_threads'))) {
        await k.schema.createTable('sup_threads', (t) => {
          t.increments('id');
          t.integer('unit_id').unsigned().references('units.id'); // null: a visitor on the platform's address (later)
          t.integer('user_id').unsigned(); // bk_users.id in that unit
          t.string('name', 160).notNullable(); // who asked, as it was then
          t.string('mobile', 10);
          t.string('role_text', 40);
          t.string('channel', 8).notNullable().defaultTo('chat'); // chat (live) | ticket
          t.string('status', 8).notNullable().defaultTo('open'); // open (team to reply) | pending (waiting on the unit) | solved
          t.string('subject', 160).notNullable();
          t.string('page', 60); // the screen they were on
          t.integer('assignee_id').unsigned(); // platform_admins.id
          t.integer('ticket_no').unsigned().unique(); // R-1001…, once it is a ticket
          t.dateTime('last_msg_at').notNullable();
          t.string('last_from', 6).notNullable().defaultTo('unit'); // unit | team
          t.integer('unit_last_id').unsigned().notNullable().defaultTo(0); // last message from the unit
          t.integer('team_last_id').unsigned().notNullable().defaultTo(0); // last message the unit can see from the team
          t.integer('unit_seen_id').unsigned().notNullable().defaultTo(0);
          t.integer('team_seen_id').unsigned().notNullable().defaultTo(0);
          t.dateTime('first_reply_at');
          t.dateTime('solved_at');
          t.string('solved_by', 160);
          t.tinyint('rating').unsigned(); // 1..5 from the person once solved
          t.dateTime('created_at').notNullable();
          t.index(['unit_id', 'user_id', 'id']);
          t.index(['status', 'last_msg_at']);
          t.index(['assignee_id', 'status']);
        });
      }
      if (!(await k.schema.hasTable('sup_msgs'))) {
        await k.schema.createTable('sup_msgs', (t) => {
          t.increments('id');
          t.integer('thread_id').unsigned().notNullable().references('sup_threads.id').onDelete('CASCADE');
          t.string('who', 6).notNullable(); // unit | team | note (team only) | system
          t.string('author', 160);
          t.integer('author_id').unsigned();
          t.text('body').notNullable();
          t.dateTime('created_at').notNullable();
          t.index(['thread_id', 'id']);
        });
      }
      // platform admins who pressed Online in the inbox (online while seen in the last 2 minutes)
      if (!(await k.schema.hasTable('sup_agents'))) {
        await k.schema.createTable('sup_agents', (t) => {
          t.integer('admin_id').unsigned().primary();
          t.string('status', 6).notNullable().defaultTo('away'); // online | away
          t.dateTime('last_ping');
        });
      }
    },
    async down() {},
  },
  // Help articles for the Help button: the help bot answers from them, and the team writes them in
  // Platform admin › Support › Help articles. Platform-wide, not unit-owned.
  '013_help_articles': {
    async up(k) {
      if (!(await k.schema.hasTable('sup_articles'))) {
        await k.schema.createTable('sup_articles', (t) => {
          t.increments('id');
          t.string('seed_key', 40).unique(); // articles that ship with Regidesk (lib/helpseed.js)
          t.string('cat', 40).notNullable();
          t.string('title', 160).notNullable();
          t.text('body').notNullable(); // plain text: blank line = new paragraph, "- " = bullet
          t.string('keywords', 400); // other words people use, comma separated
          t.string('status', 10).notNullable().defaultTo('published'); // published | draft
          t.integer('sort').notNullable().defaultTo(100);
          t.integer('views').unsigned().notNullable().defaultTo(0);
          t.integer('helpful').unsigned().notNullable().defaultTo(0);
          t.integer('not_helpful').unsigned().notNullable().defaultTo(0);
          t.string('updated_by', 160);
          t.dateTime('updated_at').notNullable();
          t.index(['status', 'sort']);
        });
      }
      // questions the help bot found no article for, so the team knows what to write next
      if (!(await k.schema.hasTable('sup_misses'))) {
        await k.schema.createTable('sup_misses', (t) => {
          t.increments('id');
          t.string('question', 300).notNullable();
          t.integer('unit_id').unsigned();
          t.dateTime('created_at').notNullable();
          t.index(['created_at']);
        });
      }
    },
    async down() {},
  },
};
