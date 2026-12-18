# Regidesk: rules for anyone changing this code

Forefirst Booking for many units on one hosted app (Next.js + MySQL/knex, deployed on Hostinger).
Mak (the owner) set these rules. Follow them in every PR.

- Mock first, build after Mak approves the design.
- Every PR gets Mak's PTL before merge. Keep PRs small.
- Migrations in lib/schema.js: only add new ones, never edit a shipped one, only add tables, columns and indexes.
  Anything that removes or narrows needs Mak's OK first.
- Every unit-owned table has unit_id; its indexes and unique rules start with unit_id.
- Query unit-owned tables only through bk() / bkInsert() in lib/unit.js. `npm run check` enforces it.
- The platform domain is a setting (platform_settings.domain), never written into code or links. Build links with unitUrl().
- Mobile numbers are 10 digits. Times are shown in IST.
- No native alert/confirm/prompt: use in-page dialogs and toasts.
- Speed: every PR that touches a main screen notes its query count and page size; no query may scan a whole table.

Tests need a MySQL database whose name contains "test" (they empty it):
`DB_NAME=regidesk_test DB_USER=... DB_PASSWORD=... npm test`
