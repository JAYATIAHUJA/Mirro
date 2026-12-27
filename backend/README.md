# Mirro backend

This Fastify/TypeScript package serves authentication, workspace and board metadata, a persistent shared canvas, and board discussions. Use **Shared boards** in the Mirro workspace to open the server-backed view. Existing local boards remain separate.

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

The shared policy reserves canvas writes to owners and editors. Owners, editors and commenters may write discussions; viewers may only read.

## Shared canvas

Run migration `003_canvas` before serving the canvas routes. Object routes take `Authorization: Bearer <token>` and do not fall back to cookies. The server enforces board membership, and only owners and editors can mutate the document.

| Route | Behavior |
| --- | --- |
| `GET /api/boards/:board_id/objects` | Return `{ "objects": [...] }`. |
| `POST /api/boards/:board_id/objects` | Create a shape and return `201` with `{ "id": "..." }`. All types accept `x`, `y`, `w`, `h` and `text`. A `connector` can alternatively specify `start` and `end` as `{ "kind": "free", "x": 0, "y": 0 }` or `{ "kind": "bound", "targetId": "...", "anchor": { "u": 0, "v": 0 } }`. Geometry PATCH detaches bound endpoints and keeps the connector's direction. |
| `PATCH /api/boards/:board_id/objects/:id` | Merge supplied fields only and return `204`. The ID and type cannot be changed. |
| `GET /api/sync/:board_id` (WebSocket upgrade) | Use the same-origin session cookie and the board UUID as the Hocuspocus document name. Commenters and viewers receive a read-only connection. |
| `POST /api/eval/session` | Registered only with `MIRRO_ENABLE_EVAL=1`. Returns `board_id`, `owner_token`, `editor_token`, `commenter_token`, `viewer_token` for an isolated board with one-hour tokens. Use only against a disposable staging database. |
| `POST /api/eval/browser-session` | Also gated. Exchanges an evaluation bearer token for its browser session cookie. Requires the app's `Origin`. |
| `GET`, `POST /api/boards/:board_id/versions` | List retained versions with a session cookie; owners and editors can save with `{ "label": "..." }`. |
| `POST /api/boards/:board_id/versions/:versionId/restore` | Owner-only, matching origin. Applies one durable update and saves a pre-restore copy unless the board already matches. |

REST and Hocuspocus share a Yjs document with an `objects` map of object IDs to field maps. Text is `Y.Text`. PostgreSQL stores only binary snapshots and incremental updates, not object rows. The server validates a proposed document, commits the update, then applies it to the live room. The database transaction locks the board, session, and applicable grant for mutations. Every 64 committed updates, it replaces the snapshot and deletes the covered tail in the same transaction. If a commit result is ambiguous or live publication throws after commit, the room is fenced until the backend restarts and reloads it.

WebSocket connections recheck current membership and session expiry when handling incoming messages and before sending document data. Role changes apply without trusting the original handshake for writes. A revoked client can retain a copy of data it already received. Browser cookie sessions do not expose bearer credentials to JavaScript; outside the gated evaluation route, no browser REST bearer issuance flow is provided in this stage.

Run one backend process for live rooms, or configure `MIRRO_REDIS_URL` on every API and realtime replica. PostgreSQL is still the source of truth: replicas reload committed revisions after Redis notifications and reconcile open rooms every two seconds. Cursor awareness is ephemeral. The server derives cursor labels from authenticated accounts and checks outbound access in PostgreSQL. A private staging cache advances by database sequence and is discarded after failed transactions. `009_board_versions` retains the last 30 automatic, 50 named, and 20 pre-restore versions per board. Local boards are not automatically migrated.

## Invitations and share links

Run migration `005_sharing`. In a shared board, the owner can open **Share**, choose a role and expiry, and copy a one-time invitation or reusable link. An invitation targets an existing account ID, not an email address. Recipients can find their account ID on the Shared boards page. Mirro does not send invitation email or verify an address in this flow.

| Route | Behavior |
| --- | --- |
| `GET /api/boards/:boardId/shares` | Owner only. Returns up to 100 shares, with active shares first. No token or digest is returned. |
| `POST /api/boards/:boardId/shares` | Owner only. Accepts `kind` (`invitation` or `link`), `role` (`editor`, `commenter`, or `viewer`), optional `expires_in_hours` (1–168, default 24), and `recipient_id` for invitations only. Returns `201` with `share` metadata and the URL. |
| `DELETE /api/boards/:boardId/shares/:shareId` | Owner only. Revokes the share, returning `204` on repeat revocation too. |
| `POST /api/shares/redeem` | Signed-in user, matching origin, body `{ "token": "..." }`. Returns the board ID and effective role. A missing, expired, revoked, used, or wrong-account share returns `404`. |

The URL carries its random token in a fragment, so opening it does not send the token in the HTTP request. The join form submits the token only after sign-in and confirmation. PostgreSQL stores a digest, and the owner cannot retrieve the URL later. Treat reusable links as credentials and share them privately.

Redemption grants only the addressed board. It adds workspace membership if needed, but membership does not expose other boards. Existing roles are unchanged. The grant and single-use consumption happen in one transaction under the board lock. Revoking a share stops future redemption, not access it already granted; remove the applicable board grant or workspace membership to revoke existing access.

## Discussions and notifications

Run migration `004_discussions`. These routes use the browser session cookie and require the configured origin for writes. Threads and replies are relational, not Yjs data. Session and board access are checked in the transaction that reads or writes a thread.

| Route | Behavior |
| --- | --- |
| `GET /api/boards/:boardId/threads` | Return `threads` newest first, with each attachment's `object_deleted` status. |
| `GET /api/boards/:boardId/threads/:threadId` | Return `thread` and a page of `messages`. Messages within the page are oldest first. |
| `POST /api/boards/:boardId/threads` | Create a thread and its first message with `{ "id", "object_id", "body", "mention_ids"? }`. The object must exist in the current committed canvas. |
| `POST /api/boards/:boardId/threads/:threadId/replies` | Add a reply to an open thread with `{ "id", "body", "mention_ids"? }`. A resolved thread returns `409`. |
| `PATCH /api/boards/:boardId/threads/:threadId` | Set `{ "resolved": true }` or `{ "resolved": false }`. Owners and editors can change any thread, commenters only their own. |
| `GET /api/notifications` | Return `notifications`, newest first, and `unread_count` across all pages. Each entry includes board, thread, message and object IDs for navigation. |
| `PUT /api/notifications/:boardId/:messageId/read` | Mark the signed-in recipient's notification read. Repeats preserve the original read timestamp. |
| `GET /api/discussion-events` | Authenticated server-sent events. A `ready` event triggers a fresh read; a `change` event identifies an accessible board whose discussion or inbox state should be refreshed. |

Lists return up to 50 entries and a `next_before` cursor (or `null`). Use it as `?before=...` for the previous page. Supply a fresh UUID for each new message or thread. Creation returns `201 { "id": "..." }`. Retrying the same ID and content returns `200` without a second message or notification. A conflicting reuse returns `409`. Message bodies are plain text, up to 2,000 characters. Pass mention user IDs selected from that board's roster, not typed labels; the server rejects IDs without current board access.

The message, mentions and notifications commit in one transaction. Mentioned members and prior thread participants receive at most one notification per message, excluding its author. Unread state belongs to the recipient and survives a backend restart. Revoked board access hides the corresponding notifications. Deleting an object preserves the thread and its history; restoring the same ID reattaches it. A deleted attachment does not itself resolve the thread. Deleting the board deletes its threads and notifications.

No separate notification service is used. The stream sends invalidations after commit, never message text. It checks current session and board grants before sending a board change. Read-state invalidations target the recipient's own sessions. PostgreSQL and the REST API remain authoritative; no event history is needed to recover on reconnect. Forward this route without buffering and with a timeout greater than the 20-second heartbeat. Keep frontend, REST, event stream and WebSocket routes on the same origin.

In the shared view, select an object to start a discussion, use the roster picker to attach mentions, and open threads from pins or the sidebar. Opening an inbox item navigates to its board and thread, marks it read and centers the attached object when it exists. Deleted attachments retain the thread and inbox history without a pin.

For local development, run the backend with `MIRRO_ORIGIN` set to the exact Vite URL and run `npm run dev` from the repository root. The Vite `/api` proxy defaults to `http://127.0.0.1:3001`; override it with `MIRRO_API_TARGET` if necessary. In production, route `/api` to the backend on the same origin as the frontend and enable WebSocket upgrades on `/api/sync/`.

## AI facilitator

On a shared board, **AI facilitator** lets owners and editors generate cited meeting briefs, group sticky notes, and create editable diagrams. Proposals are private to the requester while they retain an eligible role. Applying a proposal changes the shared canvas. The facilitator reads committed canvas state, not local-only boards, discussions, or account information.

### Configure Ollama

1. Install and run [Ollama](https://ollama.com/download). For local-only deployments, set `OLLAMA_NO_CLOUD=1` for its server process. Pull the Apache-2.0 model with `ollama pull qwen2.5:7b`.
2. Set `MIRRO_AI_MODEL=qwen2.5:7b` and restart Mirro's backend. An unset model disables new jobs and the worker. The default endpoint is `http://127.0.0.1:11434`. To run a separate worker, set `MIRRO_AI_IN_PROCESS=0` on the API and realtime instances and run `npm run worker` with `DATABASE_URL` and the same model settings.
3. For a remote self-hosted Ollama endpoint, set `MIRRO_AI_URL` to its HTTPS origin. This endpoint receives board excerpts. If its gateway requires a bearer key, inject `MIRRO_AI_API_KEY` into the backend process from your secret manager. Keys require HTTPS and never belong in URLs, code, or client config. Mirro does not follow redirects or take endpoint or model settings from the browser.

The example model is a starting point, not a quality guarantee. Structured output quality, model load time, and generation speed depend on the model, Ollama version, and hardware. Self-hosted inference avoids per-call API fees but still uses compute and memory. Measure on representative synthetic notes before enabling it for users.

### Job API and processing

- `POST /api/boards/:boardId/ai-jobs` accepts `{ request_id, selected_ids }`. Use a UUID and up to 16 unique object IDs, or `[]` for a board excerpt. It requires a cookie session and the exact app origin, and returns `202 { job }` without waiting for inference. Repeating the same ID and scope returns the original job while its record exists; reuse for another scope or board returns `409`. Limits are one active job and 12 accepted submissions per requester per hour.
- `GET /api/boards/:boardId/ai-jobs` returns `enabled` and up to 10 recent jobs for the requester, without the inputs or other users' jobs. The panel polls while it is open and work is active. Progress reflects state and attempt, not a percentage.
- PostgreSQL stores a bounded excerpt with each active job: up to 24 text-bearing objects, 280 code points per object, and 4,500 total UTF-8 bytes of text. Results report omitted and shortened objects. Raw inputs are cleared when the job completes or fails permanently. While the worker is enabled, it removes terminal records after seven days. Deleting the board deletes its jobs.
- One worker per backend process claims jobs with `FOR UPDATE SKIP LOCKED`, then releases the database connection before inference. Jobs waiting over ten minutes expire. Inference has a 90-second attempt deadline and up to three attempts, with backoff for transient failures. A 105-second lease makes interrupted jobs recoverable; a stale attempt cannot finish or overwrite a replacement. Reclamation may repeat a model call that already reached the provider. Access is checked before inference, before publishing a result, and on reads. Revocation cannot recall data already sent.
- PostgreSQL is the default because it already holds board authorization and avoids another service. Redis/BullMQ offers richer scheduling but adds a separate operating and durability boundary. Reconsider if measured queue load interferes with canvas sync or scheduling requirements outgrow this worker.

Board text is untrusted. The model receives it as data, with no tools, SQL, shell, or canvas credentials. Mirro independently validates the JSON shape, length, and source IDs, and displays generated text as plain text. Even structurally valid output can be wrong.

### Cited meeting briefs

Choose **Summarize board** or **Summarize selection**. The draft includes an executive summary, themes, recorded decisions, open questions, and action items. Open each citation to see verbatim evidence and jump to its source. Summaries sample across frames and ungrouped areas within the context budget, so large boards may be represented by an excerpt. The result reports coverage.

Mirro checks each citation against the actual excerpt. Decisions and actions must use recorded wording and explicit markers such as `Decision:` and `Action:`. Owner and deadline fields must follow the action and be quoted in full. For example: `Action: Write sync tests; Owner: Priya Shah; Deadline: Friday afternoon`. Unlabelled decisions, commitments and assignments can be omitted. Citation validation does not prove every interpretation.

**Insert brief** adds a frame of editable section cards with source IDs and quotes, without altering the source objects. Insertion rejects changed or deleted cited text. The requester can undo and redo through the same revisioned transaction path used by diagrams. Undo refuses to delete edited or referenced cards. Clustering also uses grouped apply and undo, but does not support redo. Old paragraph-only summaries remain readable and cannot be inserted.

### Cluster selected sticky notes

Shift-click 2–16 text-bearing sticky notes, choose **Cluster with AI**, review the proposed themes, then select **Apply clusters**. The job API accepts `kind: "cluster"` with the selected IDs; absent `kind` still requests a summary. Unlike summaries, clustering sends complete note text or rejects the selection if it exceeds the budget (600 code points per note and 4,500 bytes of JSON-encoded text in total). The model only returns `{ themes: [{ label, note_ids }] }`. Each selected ID must occur once, labels must be distinct, and coordinates or other fields are rejected.

The editor sends empty-body POSTs to `/api/boards/:boardId/ai-jobs/:jobId/apply` or `/undo`. The requester must still be an owner or editor. Apply rejects changes to any selected note since enqueue, including deletion, instead of using stale data. The server deterministically lays out editable frames and preserves the original note IDs, text, sizes and styles. It leaves other objects untouched, although connectors bound to moved notes follow their existing anchors. Use **Show frame** to find a generated frame or rename its label from the facilitator panel.

Apply and undo each commit one durable Yjs update, atomically with the job receipt. Repeating either call cannot duplicate the edit. Only the requester can undo, while the job record is retained. Undo restores note positions and previous frame membership, preserves later text and styling changes to the notes, and rejects conflicting moves, missing notes, or changed or reused frames rather than overwriting other work. Applying an undone job again is a no-op; submit a new clustering job to regroup.

`src/ai/contracts.ts` defines a future versioned proposal schema for `create_note` and `update_text`. No route executes it. A future Apply action should recheck role and preconditions against current committed Yjs state, assign note IDs and placement on the server, and commit one batch through the durable canvas path. Undo should reverse only that user's batch and flag conflicts if the affected content has changed. It must not rewind the board or erase unrelated collaborator edits.

### Generate a diagram from text

Run migration `008_ai_diagrams`. Enter up to 900 characters in **Diagram description**, choose **Generate diagram**, review the nodes and connections, then **Apply diagram**. Owners and editors can move and resize shapes, move frames with their contents, rebind connector ends, and edit labels. Relationship text renders on the canvas itself.

Submit `kind: "diagram"`, `prompt`, and `selected_ids: []` to the existing jobs API. Only the prompt is sent to the model, not the board. The worker validates a title, up to 18 nodes (`rect`, `ellipse`, or `sticky`), and up to 36 directed edges. Disconnected nodes and directed cycles are supported; missing endpoints, duplicate directed pairs, self-loops, unknown fields, and HTML tags are rejected. Labels are data and are never interpreted as code.

The backend uses Dagre to arrange nodes left to right. It creates a native frame, shapes, and bound arrow connectors, checking the footprint against current board objects before writing. ELK supports richer compound layouts, ports, and routing, but would add complexity that Mirro's two-endpoint connectors cannot render. Dagre is a backend dependency and adds no browser bundle weight. Mirro does not store Dagre bend points, so lines may cross in dense graphs.

`POST /api/boards/:boardId/ai-diagrams/:jobId/{apply,undo,redo}` accepts `{ revision }`, starting at `0`. Only the requester with current edit access can change diagram history. Each transition commits one CRDT update and receipt, then broadcasts; retried and stale revisions cannot repeat or reverse a later action. Undo rejects changed objects and later references to generated IDs. Redo restores the same IDs and placement, rejecting occupied space or ID collisions. History remains available while the job record exists.

### Design critique and voice

Submit `kind: "critique"` in the facilitator to review the selected objects or a board excerpt. The worker validates every attached ID. Publishing creates labelled object discussion threads in one transaction, refuses changed source labels, and returns the existing thread IDs on retries.

`MIRRO_VOICE_URL` enables the authenticated voice upload route for board editors. It forwards up to 2 MiB to the deployment's private Whisper service and returns a transcript for review. The recording is not stored in PostgreSQL. Inserting the transcript uses the same CRDT edit and undo flow as any sticky note.

### Test the provider

`npm test` runs real PostgreSQL checks and an HTTP fixture for the Ollama adapter. To also test live inference on synthetic text, configure Ollama and `MIRRO_AI_MODEL`, set `MIRRO_AI_LIVE_TEST=1`, then run this from `backend/`:

```sh
node --test --test-name-pattern="live Ollama" test/ai.check.ts test/clustering.check.ts test/diagram.check.ts
```

To run all three capabilities through the real job worker and disposable PostgreSQL board, also configure `MIRRO_PG_BIN` if needed and run:

```sh
node --test --test-name-pattern="live facilitator end-to-end" test/brief.check.ts
```

The test prints synthetic results, completion time, provider response latency, and token counts when Ollama returns them. Local Ollama has no per-call provider fee; hosted costs depend on endpoint pricing and are not inferred from tokens alone.

## Verify

Run `npm run typecheck` and `npm test`. Tests reuse the durability experiment's temporary PostgreSQL launcher and never touch the existing PostgreSQL service. Set `MIRRO_PG_BIN` to the absolute directory containing `initdb`, `pg_ctl`, and `postgres`. Suites cover authentication, tenant isolation, realtime canvas authorization and recovery, discussion transactions and event delivery, and share authorization, concurrent redemption, expiry and rollback.
