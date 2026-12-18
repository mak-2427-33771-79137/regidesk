# Regidesk

Forefirst Booking for many units: guest rooms and bands, booked from a phone, approved by the CO, with WhatsApp updates. One hosted app; each unit gets its own web address.

## Run it

1. Node 22 and a MySQL 8 database.
2. Copy `.env.example` to `.env.local` and fill it in. Tables are created on first start.
3. `npm install`, then `npm run dev`.

Checks: `npm run check` (every query on unit data is limited to one unit), `npm test` (needs a test database, see CLAUDE.md), `npm run build`.

## Deploy on Hostinger

hPanel › Websites › Add website › Node.js web app › Import Git repository. Framework Next.js, Node 22, build command `build`, entry file `server.js`. Add the variables from `.env.example` (DB_HOST must be `127.0.0.1`). `/api/health` shows whether the app reaches the database.

## Bringing forefirst.org in (one time)

`scripts/import-forefirst.mjs` copies Forefirst Booking's rooms, people, bookings, bands, band payments, history and band settings into regidesk as a new unit. It only reads the Forefirst database. Run it on the server, where both databases are reachable at 127.0.0.1:

```
SRC_DB_NAME=... SRC_DB_USER=... SRC_DB_PASSWORD=... node scripts/import-forefirst.mjs --domain forefirst.org            # dry run
SRC_DB_NAME=... SRC_DB_USER=... SRC_DB_PASSWORD=... node scripts/import-forefirst.mjs --domain forefirst.org --commit   # import
```

The unit starts as "setting up" (no WhatsApp goes out) and forefirst.org is added unverified. Check it, then make it live in Platform admin.
