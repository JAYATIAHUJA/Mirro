# Mirro backend

This Fastify/TypeScript package serves authentication, workspace and board metadata, and a persistent shared canvas API. The existing frontend and local workspace do not connect to it yet.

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
- There is no password reset, email verification, or account management yet. Future email-bound invitations must not treat a registered but unverified address as proof of identity.

## Workspaces and boards

Migration `002_boards` upgrades an existing auth database in place. Run `npm run migrate` before starting this version. All routes below use the browser session cookie, require the configured origin on mutations, and return `Cache-Control: no-store`.

| Routes | Behavior |
| --- | --- |
| `GET`, `POST /api/workspaces` | List your workspaces or create one with `{ "name": "..." }`. Creation also adds the owner as a member. |
| `GET /api/workspaces/:workspaceId/members` | The owner can list member IDs and display labels. |
| `PUT`, `DELETE /api/workspaces/:workspaceId/members/:userId` | The owner can add an existing account by ID or remove it. Removal revokes that member's grants in the workspace. The owner cannot remove themselves. |
| `GET`, `POST /api/workspaces/:workspaceId/boards` | List only boards visible to the caller, or create a board with `{ "title": "..." }` as the workspace owner. |
| `GET`, `PATCH`, `DELETE /api/boards/:boardId` | Read board metadata and your role. Only the owner can rename with `{ "title": "..." }` or delete. |
| `GET /api/boards/:boardId/members` | List IDs, short display labels and roles of actual board members, including the owner. Available to owners, editors and commenters for a future mention picker. Labels are not verified identities and may repeat. |
| `PUT`, `DELETE /api/boards/:boardId/grants/:userId` | The owner can give an existing workspace member `{ "role": "editor" }` (`editor`, `commenter`, or `viewer`) or remove their grant. |

Workspace membership alone grants no access to individual boards. The workspace owner is the implicit, non-transferable owner of its boards. A caller without a valid session gets `401`; a workspace or board not visible to a signed-in caller returns `404`. A visible resource with insufficient permission returns `403`. Database foreign keys prevent cross-workspace grants and delete grants with a removed membership or board.

The shared policy reserves canvas writes to owners and editors. Owners, editors and commenters may write discussions; viewers may only read. The discussion endpoints themselves are not implemented yet.

## Shared canvas

Run migration `003_canvas` before serving the canvas routes. Object routes take `Authorization: Bearer <token>` and do not fall back to cookies. The server enforces board membership, and only owners and editors can mutate the document.

| Route | Behavior |
| --- | --- |
| `GET /api/boards/:board_id/objects` | Return `{ "objects": [...] }`. |
| `POST /api/boards/:board_id/objects` | Create a shape and return `201` with `{ "id": "..." }`. Box types (`sticky`, `rect`, `ellipse`, `text`, `frame`) require `x`, `y`, `w`, `h` and `text`. A `connector` requires `start`, `end` and `text`. Each endpoint is `{ "kind": "free", "x": 0, "y": 0 }` or `{ "kind": "bound", "targetId": "...", "anchor": { "u": 0, "v": 0 } }`. |
| `PATCH /api/boards/:board_id/objects/:id` | Merge supplied fields only and return `204`. The ID and type cannot be changed. |
| `GET /api/sync/:board_id` (WebSocket upgrade) | Use the same-origin session cookie and the board UUID as the Hocuspocus document name. Commenters and viewers receive a read-only connection. |
| `POST /api/eval/session` | Registered only when `NODE_ENV=test` and `MIRRO_ENABLE_EVAL=1`. Returns `board_id`, `owner_token`, `editor_token`, `commenter_token`, `viewer_token` for an isolated board with one-hour tokens. Use only against a disposable database and private listener. |

REST and Hocuspocus share a Yjs document with an `objects` map of object IDs to field maps. Text is `Y.Text`. PostgreSQL stores only binary snapshots and incremental updates, not object rows. The server validates a proposed document, commits the update, then applies it to the live room. The database transaction locks the board, session, and applicable grant for mutations. Every 64 committed updates, it replaces the snapshot and deletes the covered tail in the same transaction. If a commit result is ambiguous or live publication throws after commit, the room is fenced until the backend restarts and reloads it.

WebSocket connections recheck current membership and session expiry when handling incoming messages and before sending document data. Role changes apply without trusting the original handshake for writes. A revoked client can retain a copy of data it already received. Browser cookie sessions do not expose bearer credentials to JavaScript; outside the gated evaluation route, no browser REST bearer issuance flow is provided in this stage.

Run one backend process for live rooms. The current implementation reconstructs staged state per operation and rechecks outbound authorization in PostgreSQL; it has not been load-tested on large boards. Live multi-process fan-out, invitation links, browser editor integration, discussions, and notification delivery are not included.

## Verify

Run `npm run typecheck` and `npm test`. Tests reuse the durability experiment's temporary PostgreSQL launcher and never touch the existing PostgreSQL service. Set `MIRRO_PG_BIN` to the absolute directory containing `initdb`, `pg_ctl`, and `postgres`. In addition to auth and grant tests, the canvas suite uses independent Hocuspocus clients against the real WebSocket listener to check read-only roles, REST synchronization, compaction, offline merge, failed writes and reload from PostgreSQL.
