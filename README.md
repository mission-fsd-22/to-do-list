# Daily runtime (DAILY-M1-01)

Requires Node.js 24 and MySQL 8.4. This ticket provides the server health boundary and the account/session schema. Account HTTP endpoints and UI belong to later tickets.

1. Create an empty MySQL database and a database user with permissions to create and access tables in that database. Keep credentials outside Git. MySQL 8.4 installations that require encrypted authentication can provide their CA certificate through `DAILY_DB_SSL_CA_PATH`.
2. Copy `.env.example` to `.env`, then fill `DAILY_DB_USER` and `DAILY_DB_PASSWORD` with the local MySQL account you created. Keep `.env` outside Git. The bind host defaults to `127.0.0.1`; LAN binding is gated until HTTPS is decided.
3. Run `npm ci`, then `npm run migrate:local`, then `npm run start:local`. The `:local` commands load `.env`; the original commands accept environment variables supplied by the process. `GET http://127.0.0.1:3000/health` returns `200 {"status":"ready"}` only if the database answers; an outage returns `503 {"status":"unavailable"}`.

Quality commands: `npm run lint`, `npm run format:check`, `npm test` (Playwright Chromium), and `npm run test:db`. The DB integration command creates a temporary localhost MySQL instance, runs the migration twice, tests schema/empty state/health, and removes its temporary data. Set `DAILY_MYSQLD_PATH` if `mysqld` is installed elsewhere. The browser command needs the matching Chromium installed with `npx playwright install chromium`.

The credential, session, cookie, and HTTPS handoff for the next backend ticket is in [docs/account-session-handoff.md](docs/account-session-handoff.md).
