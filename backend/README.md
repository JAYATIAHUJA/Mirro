# Mirro backend: accounts and sessions

This standalone Fastify/TypeScript package currently serves authentication only. It does not change the frontend, the local workspace, or the collaboration experiments.

## Run

Use Node.js 22.18+ and an empty PostgreSQL database dedicated to Mirro. From `backend/`, run `npm ci`, supply `DATABASE_URL` through your environment or secret manager, and run `npm run migrate`. Set `MIRRO_ORIGIN` to the browser's canonical origin, without a trailing slash (for example, `https://mirro.example`). Run `npm start`.

The listener defaults to `127.0.0.1:3001`. Deploy it behind an HTTPS reverse proxy and serve the frontend and `/api` on the same origin. `HOST` and `PORT` override the bind address and port. `NODE_ENV=production` requires an HTTPS origin; development accepts loopback HTTP origins without removing the cookie's `Secure` flag. No permissive CORS policy is installed. Configure PostgreSQL transport and credentials for your deployment; the server does not bypass certificate validation.

Forwarded addresses are ignored by default. If terminating connections at a proxy, configure `MIRRO_TRUSTED_PROXIES` as a comma-separated list of exact proxy IP addresses, keep the application listener private, and have the proxy sanitize client-supplied forwarding headers. Use a migration role and a restricted application role where possible. The server checks that the migration was applied before listening; it never runs DDL on normal startup.

## HTTP contract

| Route | Behavior |
| --- | --- |
| `POST /api/auth/register` | JSON `{ "email": "...", "password": "..." }`. Creates an account and returns `201 { "user": { "id", "email" } }`, without starting a session. A duplicate normalized email returns `409`. |
| `POST /api/auth/login` | Same JSON shape. Returns `200 { "user": { "id", "email" } }` and sets a session cookie. A wrong password and an unknown account receive the same `401` response. |
| `GET /api/auth/session` | Returns `200 { "user": { "id", "email" } }` for an active cookie session, otherwise `401`. Bearer credentials are not accepted on this route. |
| `POST /api/auth/logout` | Revokes the presented session, clears the cookie and returns `204`, including on repeated logout. |

POST requests require an `Origin` header exactly matching `MIRRO_ORIGIN`. Missing and mismatched origins return `403`, including on login and logout. Auth responses are marked `Cache-Control: no-store`. Registration accepts passwords of 12–128 characters. Email is trimmed and lowercased for lookup; an address is not verified by registration.

## Storage and failure behavior

- `users` stores unique normalized emails and Argon2id password hashes. `sessions` stores only a SHA-256 digest of each random 32-byte token, its user ID and a fixed seven-day expiration. Browser cookies use the `__Host-` prefix, `Secure`, `HttpOnly`, `SameSite=Lax`, and path `/`, with no domain attribute.
- Login inserts a new session and retires the presented session in one PostgreSQL statement. Failure produces no cookie and leaves the old token valid. Other devices' sessions remain active. Logout revokes only the presented token. Expiration is checked in PostgreSQL on every session lookup. Schedule periodic deletion of expired rows operationally; this stage does not add a job scheduler.
- Login and registration are limited per client IP per route (10 and 5 attempts per minute respectively) and share a cap of four in-flight credential operations per process. Rate-limit counters are in memory and reset on restart. A deployment can also apply ingress limits.
- There is no password reset, email verification, or account management yet. Future email-bound invitations must not treat a registered but unverified address as proof of identity. Workspace membership, board roles, eval routes, WebSocket authorization, and production Yjs integration are outside this stage.

## Verify

Run `npm run typecheck` and `npm test`. Tests reuse the durability experiment's temporary PostgreSQL launcher and never touch the existing PostgreSQL service. Set `MIRRO_PG_BIN` to the absolute directory containing `initdb`, `pg_ctl`, and `postgres`. The suite checks an HTTP login response and exercises registration, cookie attributes, origin rejection, duplicate races, session reuse across application instances, failed rotation rollback, expiry, logout revocation, and throttling against PostgreSQL.
