# Mirro architecture

Mirro is a collaborative whiteboard. A browser edits a Yjs document, the server validates and stores every update in PostgreSQL before relaying it, and an asynchronous worker turns facilitator requests into proposals that become ordinary, undoable CRDT edits.

```mermaid
flowchart LR
  Browser["Browser<br/>React + Konva + Yjs<br/>IndexedDB draft cache"] -->|HTTPS /api| Caddy
  Browser <-->|WSS /api/sync/:board| Caddy
  Caddy["Caddy<br/>static web + TLS"] --> API["API (Fastify)<br/>auth, roles, REST, eval hooks"]
  Caddy --> RTA["Realtime A<br/>Hocuspocus"]
  Caddy --> RTB["Realtime B<br/>Hocuspocus"]
  API --> PG[("PostgreSQL<br/>update log, snapshots,<br/>versions, jobs, comments")]
  RTA --> PG
  RTB --> PG
  RTA <-->|board signals + presence| Redis[("Redis Pub/Sub")]
  RTB <--> Redis
  API <--> Redis
  Worker["AI worker"] --> PG
  Worker -->|optional| Ollama["Ollama<br/>Qwen2.5 (Apache-2.0)"]
  API -->|optional| Voice["Whisper tiny<br/>faster-whisper"]
```

All services are the same Node package (`backend/`) started with different commands, plus a static build of the React app (`src/`). `compose.yaml` runs the full topology with two realtime replicas.

## Data model

| Store | What lives there |
| --- | --- |
| `board_updates` | Append-only binary Yjs updates with a per-board sequence number. |
| `board_documents` | The latest compacted snapshot and the sequence it covers. Compaction runs after 64 updates and deletes the covered tail in the same transaction. |
| `board_versions` | Named versions saved by editors and up to 30 automatic checkpoints. Restore writes a new forward update, so history is never rewound. |
| `ai_jobs` | Queued, running and finished facilitator jobs with leases, retries, results and apply/undo receipts. |
| `discussion_*` | Comment threads anchored to object IDs, replies, mentions and the per-user inbox. |
| `users`, `sessions`, `workspaces`, `boards`, `board_grants`, `board_shares` | Accounts (Argon2id), hashed session tokens, workspace membership, per-board roles and expiring share links. |

A board's canvas is one Yjs `Map` of objects keyed by ID. Each object is a nested `Y.Map` with geometry and style fields and a `Y.Text` body, so concurrent edits to different fields or different characters merge instead of overwriting. An optional integer `z` field orders objects for drawing; new objects go on top and layer commands renumber the affected objects, so stacking order syncs like any other field. Rectangles may carry a `shape` (one of 12 outlines such as `diamond` or `cylinder`) and boxes and connectors a `strokeStyle` (`solid`, `dashed` or `dotted`); both are optional, so older objects and API clients that omit them still draw as plain solid rectangles. The server rejects unknown values and a `shape` on any other object type. One SVG path builder in `src/features/board/shapes.ts` draws each outline on the canvas, in exports and in template previews.

## Write path

1. A browser applies a local edit to its Yjs document and to IndexedDB, then sends the update over the WebSocket.
2. The realtime server checks the session cookie and the caller's role on every message. Viewers and commenters are read-only connections.
3. The update is applied to a private staging document inside a PostgreSQL transaction that holds the board row lock. The server validates the projected objects (types, bounds, text size, connector endpoints) and appends the update to `board_updates`.
4. Only after `COMMIT` is the update applied to the live room and broadcast. A failed transaction discards the staged document, so an invalid edit never reaches other clients.
5. The replica publishes a board signal on Redis. Other replicas reload the missing tail from PostgreSQL rather than trusting the payload, and a two-second catch-up loop repairs missed signals.

The evaluation REST endpoints (`GET/POST/PATCH /api/boards/{id}/objects`) run the same staged transaction through `canvas-store.ts`, so REST and browser edits share one CRDT history.

## Offline and reconnect

`useSharedCanvas.ts` keeps the Yjs document in IndexedDB (`y-indexeddb`). Edits made while disconnected stay in the local document and are sent with the Yjs sync handshake on reconnect; the server's state vector exchange sends back whatever the client missed. Each user has a scoped `Y.UndoManager`, so undo only reverts that user's own transactions.

## Roles

| Role | Canvas | Comments | AI | Versions | Sharing |
| --- | --- | --- | --- | --- | --- |
| Owner | edit | write, resolve | run, apply, undo | save, restore | manage grants and links |
| Editor | edit | write, resolve | run, apply, undo | save | none |
| Commenter | read | write, resolve own | none | read | none |
| Viewer | read | read | none | read | none |

Checks run on the server for every HTTP route and every WebSocket message (`boards/access.ts`). The UI hides controls but never relies on that.

## AI facilitator

Requests (`POST /api/boards/{id}/ai-jobs`) store a bounded text excerpt and return `202` immediately. A worker claims jobs with `FOR UPDATE SKIP LOCKED`, runs them under a lease with a 90-second deadline and up to three attempts, and validates the output against a strict contract before saving it:

- **Cluster**: every selected note ID exactly once, unique labels. Applying creates labelled frames and moves notes into them.
- **Diagram**: up to 18 nodes and 36 edges with declared IDs only; laid out with dagre and inserted as shapes and bound connectors.
- **Summary**: a brief whose every claim cites a verbatim quote from a board object; decisions and actions must quote their labelled source entries.
- **Critique**: at most one finding per object, published as discussion threads on those objects.

Applying a result is one Yjs update recorded with a receipt, so it syncs to everyone and the requester can undo exactly that batch. Undo is refused if someone has since edited the generated content.

Two engines implement the same provider interface (`backend/src/ai/provider.ts`):

- **Qwen2.5 through Ollama** when `MIRRO_AI_MODEL` names an Apache-2.0 Qwen2.5 size. Outputs are constrained with JSON schemas.
- **A built-in rules engine** (`backend/src/ai/rules.ts`) when no model is set: keyword clustering, arrow/relationship parsing for diagrams, quoted extraction of decisions, actions and questions, and a checklist critique. The UI labels it, and its critique comments start with "Rule-based check".

## Performance

The canvas renders through Konva with viewport culling and a cached scene index. CI runs a Chromium check that loads a 2,000-object board in fresh browser contexts and drives a pan with real pointer events; see [bench/README.md](bench/README.md) for the numbers and how to rerun them.

## Trade-offs

- Same-field conflicts follow Yjs's deterministic winner rather than wall-clock last-writer-wins. Text merges at character level, which is what users expect from concurrent typing.
- PostgreSQL is the source of truth and Redis is only a signal bus. Losing Redis delays cross-replica updates by at most the catch-up interval; it never loses data.
- Every edit is committed before broadcast. That adds a database round trip to each update but means an acknowledged edit survives a crash of any service.
- The canvas schema has no rotation or embedded images, so the UI offers neither. Pasted images and files are refused with a message instead of being stored outside the CRDT.
- Reopening a closed board still needs the server to confirm membership; the app does not cache the authenticated shell for fully offline startup.
