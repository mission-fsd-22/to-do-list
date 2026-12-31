# Daily runtime (DAILY-M1-01)

Requires Node.js 24 and MySQL 8.4. This ticket provides the server health boundary and the account/session schema. Account HTTP endpoints and UI belong to later tickets.

1. Create an empty MySQL database and a database user with permissions to create and access tables in that database. Keep credentials outside Git. MySQL 8.4 installations that require encrypted authentication can provide their CA certificate through `DAILY_DB_SSL_CA_PATH`.
2. Copy `.env.example` to `.env`, then fill `DAILY_DB_USER` and `DAILY_DB_PASSWORD` with the local MySQL account you created. Keep `.env` outside Git. The bind host defaults to `127.0.0.1`.
3. Run `npm ci`, then `npm start`. The start command loads `.env` when present, applies migrations, and starts the server. `GET http://127.0.0.1:3000/health` returns `200 {"status":"ready"}` only if the database answers; an outage returns `503 {"status":"unavailable"}`.

## Access from a second device on a trusted LAN

1. Connect the laptop and second device to the same trusted Wi-Fi/LAN. Find the laptop's IPv4 address for that network (`Get-NetIPAddress -AddressFamily IPv4` in PowerShell, or `ipconfig`). Do not use a WSL/virtual adapter address.
2. Set `DAILY_BIND_HOST` in `.env` to that specific private IPv4 address (for example `192.168.1.20`), `DAILY_PORT` to a free port (default `3000`), and `DAILY_COOKIE_SECURE=false`. Run `npm start`. Check that it prints `Daily listening on <IPv4>:<port>` and that `http://<IPv4>:<port>/health` reports `ready` on the laptop. An invalid address or occupied port fails startup. To use localhost only, restore `DAILY_BIND_HOST=127.0.0.1`.
3. If the second device cannot connect, allow inbound TCP for that port and laptop IPv4 address from the local subnet only, on the Private network profile. On Windows, an administrator can run `New-NetFirewallRule -DisplayName 'Daily trusted LAN' -Direction Inbound -Action Allow -Protocol TCP -LocalAddress <IPv4> -LocalPort <port> -RemoteAddress LocalSubnet -Profile Private`. Replace the placeholders with the actual address and port; remove this rule when LAN access is no longer needed.
4. Open `http://<IPv4>:<port>` in the second device's browser. Register or sign in, reload, inspect the profile and saved tasks, then sign out and verify the workspace is no longer accessible. Use the same IPv4 address throughout so the browser keeps the same session cookie.

HTTP carries login, session cookies, and tasks without encryption. Use this only on a trusted LAN. Do not forward the port on a router or expose it to the internet.

Quality commands: `npm run lint`, `npm run format:check`, `npm test` (Playwright Chromium), and `npm run test:db`. The DB integration command creates a temporary localhost MySQL instance, runs the migration twice, tests schema/empty state/health, and removes its temporary data. Set `DAILY_MYSQLD_PATH` if `mysqld` is installed elsewhere. The browser command needs the matching Chromium installed with `npx playwright install chromium`.

For UUID database startup, backup, restore, and outage recovery, see [docs/mysql-operations.md](docs/mysql-operations.md). The disposable recovery drill is `node tests/backup-restore-drill.js`.

The credential, session, cookie, and HTTPS handoff for the next backend ticket is in [docs/account-session-handoff.md](docs/account-session-handoff.md).
