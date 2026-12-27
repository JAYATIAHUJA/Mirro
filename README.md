# Mirro

Mirro is a realtime collaborative whiteboard with an AI facilitator. Many people edit one infinite canvas at once through a Yjs CRDT, edits made offline merge on reconnect, and the facilitator clusters sticky notes, turns text into diagrams, writes cited board summaries with action items, and critiques system designs. Every AI result is an ordinary CRDT edit that syncs to everyone and can be undone.

![Two people on the seeded retro board, with the editor's live cursor](docs/screenshots/retro-owner.png)

**Live:** https://mirro-qqa2.onrender.com (sign in as `owner@demo.mirro.test`, `editor@…`, `commenter@…` or `viewer@demo.mirro.test` with password `mirro-demo-2026`; the test hooks below are enabled there). It runs on Render's free plan, so the first visit after a quiet spell can take about a minute to wake.

## Evaluate in five minutes

Create an untracked `.env` with a generated database password, then start the stack (or see [Run without Docker](#run-without-docker)):

```dotenv
MIRRO_DB_PASSWORD=replace-with-a-generated-password
MIRRO_ENABLE_EVAL=1
MIRRO_DEMO_PASSWORD=mirro-demo-2026
```

```sh
docker compose --profile demo up --build     # app on http://localhost:8080, demo accounts seeded
```

**Test hooks** (enable with `MIRRO_ENABLE_EVAL=1`; kept exactly as specified):

```sh
curl -X POST http://localhost:8080/api/eval/session
# {"board_id":"…","owner_token":"…","editor_token":"…","commenter_token":"…","viewer_token":"…"}
curl http://localhost:8080/api/boards/$BOARD/objects -H "Authorization: Bearer $VIEWER"
curl -X POST http://localhost:8080/api/boards/$BOARD/objects -H "Authorization: Bearer $EDITOR" \
  -H "content-type: application/json" -d '{"type":"sticky","x":10,"y":20,"w":160,"h":120,"text":"hello"}'
curl -X PATCH http://localhost:8080/api/boards/$BOARD/objects/$ID -H "Authorization: Bearer $EDITOR" \
  -H "content-type: application/json" -d '{"text":"edited"}'
```

**Open the same board in a browser as any of those users:** `http://localhost:8080/shared/{board_id}?token={token}` (`/b/{board_id}?token=…` also works). The page exchanges the token for a session cookie and removes it from the address bar. Use a separate browser profile or incognito window per user.

**Test logins.** The `demo` profile runs the seed (without Docker, run `npm run seed` in `backend/`). It creates a workspace with a **Sprint 42 retro** and a **Checkout system design** board shared with four accounts, all using the password you set:

| Email | Role | Can do |
| --- | --- | --- |
| `owner@demo.mirro.test` | owner | everything, including sharing, roles and version restore |
| `editor@demo.mirro.test` | editor | edit, comment, run and undo AI, save versions |
| `commenter@demo.mirro.test` | commenter | read and comment |
| `viewer@demo.mirro.test` | viewer | read only |

**Deploy to Render:** `render.yaml` creates one Docker web service (API, realtime sync and the web app in one process, see the `app` stage in the `Dockerfile`) and a PostgreSQL database. In Render choose **New → Blueprint**, pick this repository, and set `MIRRO_DEMO_PASSWORD`. The service runs migrations and the demo seed on start, uses `RENDER_EXTERNAL_URL` as its origin and the built-in rules engine for AI. All settings are listed in [.env.example](.env.example).

## Feature status

Every row links to the automated check that covers it. CI runs all of them on each push ([workflow](.github/workflows/verify.yml)).

| Brief | What | Evidence |
| --- | --- | --- |
| Auth & roles | Accounts (Argon2id), workspaces, boards, owner/editor/commenter/viewer enforced on every HTTP route and WebSocket message, expiring share links | `backend/test/auth.check.ts`, `boards.check.ts`, `sharing.check.ts`, `seed.check.ts` |
| Canvas | Infinite canvas with 10–400% zoom (pinch or Ctrl+wheel zooms, trackpad scroll pans, mouse wheel zooms), Shift+1 fit / Shift+2 selection, minimap; stickies, text, connectors, frames, ellipses and a 12-shape library (rounded, pill, diamond, triangle, hexagon, parallelogram, cylinder, document, star, block arrow, speech bubble); shapes and frames are drawn by dragging to any size (Shift equal sides, Alt from the centre) while sticky notes and text still drop in with a click, and typing starts straight away; "+" handles add a connected copy or drag out an arrow; smart guides snap edges and centres while dragging (hold Ctrl/⌘ to move freely); align, distribute and tidy a selection; change shape, solid/dashed/dotted borders and exact width and height from the selection toolbar; multi-select styling toolbar (12 fills, custom colour, font size steps), corner-resizing text scales its font; layer order that syncs; system-clipboard copy/cut/paste at the cursor, pasted text lists become sticky grids; single-key tools and a `?` shortcut sheet; per-user undo/redo | `src/features/board/*.test.ts`, `bench/shared-browser.mjs`, `bench/ui-check.mjs` |
| Realtime | Yjs CRDT over WebSockets, named live cursors, six signed-in Chromium browsers editing at once with no lost edits, REST and browser edits in one history | `bench/shared-browser.mjs`, `backend/test/canvas.check.ts` |
| Offline & history | IndexedDB draft cache with merge on reconnect, PostgreSQL update log with compaction, named versions and automatic checkpoints, owner restore | `src/features/discussions/sharedDocument.test.ts`, `backend/test/canvas.check.ts` |
| Performance | 2,000-object board: worst browser load 1,117 ms on a laptop and 425 ms in [CI](https://github.com/JAYATIAHUJA/Mirro/actions/runs/52129035778); pan frame interval 33 ms median, 34 ms worst in CI | `bench/shared-browser.mjs`, `backend/test/shared-benchmark.mjs`, [bench/README.md](bench/README.md) |
| Comments | Threads anchored to objects, @mentions, resolve, live notifications and inbox | `backend/test/discussions.check.ts` |
| AI facilitator | Cluster stickies, text to diagram, cited summary with decisions and action items; async jobs with progress, applied as one CRDT update, undoable | `backend/test/clustering.check.ts`, `diagram.check.ts`, `brief.check.ts`, `ai.check.ts`, `rules.check.ts` |
| G1 export & templates | PNG, SVG and PDF export; searchable gallery of 12 templates in five categories (meetings, planning, strategy, research, diagrams), also offered on an empty board | `src/features/discussions/boardTemplates.test.ts`, `sharedDocument.test.ts` (SVG export) |
| G2 smooth panning | Viewport culling and a cached scene index keep 2,000 objects interactive | `bench/shared-browser.mjs` |
| Bonus: design critique | The facilitator reviews a diagram and leaves one comment thread per weak spot | `backend/test/brief.check.ts`, `rules.check.ts` |
| Bonus: voice | Record in the browser, transcribe with Whisper tiny, edit, insert as a sticky | `backend/src/ai/voice.ts`, `voice/` |
| Bonus: two instances | Two realtime replicas linked by Redis Pub/Sub, with PostgreSQL catch-up | `backend/test/canvas.check.ts` (two-replica case, runs with Redis in CI) |

Not verified: live Qwen2.5 inference in CI (covered by opt-in tests with a local Ollama), voice with a physical microphone, and a public deployment.

## AI facilitator

| | |
| --- | --- |
| ![AI facilitator brief](docs/screenshots/ai-facilitator.png) | ![System design board](docs/screenshots/system-design.png) |

Two engines implement the same contract:

- **Qwen2.5 via Ollama** (Apache-2.0, open weights) when `MIRRO_AI_MODEL` is `qwen2.5:0.5b`, `1.5b`, `7b`, `14b` or `32b`. Compose starts Ollama and pulls the model.
- **Built-in rules engine** when no model is configured: keyword clustering, arrow and relationship parsing for diagrams, verbatim extraction of `Decision:`, `Action: …; Owner: …; Deadline: …` and questions, and a checklist design critique. The panel says when it is active, and its critique comments start with "Rule-based check".

Both return results through the same validators, so a summary can only cite text that is actually on the board, and clusters must use every selected note exactly once.

## Run without Docker

You need Node 22.18+ and PostgreSQL 16+.

```sh
cd backend
DATABASE_URL=postgres://… npm run migrate
DATABASE_URL=postgres://… MIRRO_DEMO_PASSWORD=mirro-demo-2026 npm run seed
DATABASE_URL=postgres://… MIRRO_ORIGIN=http://localhost:5173 MIRRO_ENABLE_EVAL=1 npm start
cd .. && npm run dev        # http://localhost:5173, proxies /api to the backend
```

Leave `MIRRO_AI_MODEL` unset to use the rules engine, or point `MIRRO_AI_URL` at an Ollama with a Qwen2.5 model.

## Tests

```sh
npm run lint && npm test                         # web unit tests
cd backend && npm run typecheck && npm test      # PostgreSQL integration tests (set MIRRO_PG_BIN)
node bench/shared-browser.mjs                    # six Chromium browsers + 2,000-object load and pan
node bench/ui-check.mjs                          # drives zoom, styling, paste, templates, shapes and layers in Chromium
node bench/screenshots.mjs                       # regenerates docs/screenshots
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for the design and trade-offs, [backend/README.md](backend/README.md) for the full API, and [docs/ai-usage.md](docs/ai-usage.md) for how AI tools were used to build this.

## Deployment notes
The minimal `.env` for the full stack is below. Use a generated URL-safe password, not the example placeholder.

```dotenv
MIRRO_DB_PASSWORD=replace-with-a-generated-password
MIRRO_ORIGIN=http://localhost:8080
MIRRO_AI_MODEL=qwen2.5:7b
```

```sh
docker compose up --build
```

Open [http://localhost:8080](http://localhost:8080), go to **Shared boards**, and create an account and board. The model service downloads the configured weights on first start. To enable voice, add `MIRRO_VOICE_URL=http://voice:8090` to `.env` and start with `docker compose --profile voice up --build`. Whisper downloads its model on first start. Record under **Board tools**, edit the transcript, and insert it as a normal sticky note. The app does not use browser-vendor speech recognition.

For a hosted deployment, point DNS at the host, set `MIRRO_SITE` to the hostname, `MIRRO_ORIGIN` to its exact HTTPS origin, `NODE_ENV=production`, and configure `MIRRO_HTTP_BIND` and `MIRRO_HTTPS_BIND` for ports 80 and 443. Only Caddy should be publicly reachable. Keep the API, realtime instances, PostgreSQL, Redis, Ollama, and Whisper on a trusted private network. Do not expose the eval flag on a real workspace deployment.

The text inference adapter only accepts Apache-2.0 [Qwen2.5](https://huggingface.co/Qwen/Qwen2.5-7B-Instruct) releases `0.5b`, `1.5b`, `7b`, `14b`, and `32b`. It does not accept the differently licensed 3B or 72B variants. For smaller CPU deployments, `1.5b` reduces resource needs but may produce less reliable structured output. Voice runs MIT-licensed [Whisper tiny](https://huggingface.co/Systran/faster-whisper-tiny) using `faster-whisper`. Board excerpts and audio are sent only to the configured services; they aren't sent to public AI APIs by default.

## Evaluation

Enable `MIRRO_ENABLE_EVAL=1` only on a disposable staging deployment. Create an isolated board and four one-hour tokens with `POST /api/eval/session`. Use `Authorization: Bearer <token>` for:

| Request | Response |
| --- | --- |
| `GET /api/boards/{board_id}/objects` | `200 {"objects":[...]}` |
| `POST /api/boards/{board_id}/objects` | `201 {"id":"..."}` |
| `PATCH /api/boards/{board_id}/objects/{id}` | `204` |

Creation accepts `{"type":"sticky","x":10,"y":20,"w":200,"h":140,"text":"Hello"}`. Valid types are `sticky`, `rect`, `ellipse`, `text`, `connector`, and `frame`. PATCH takes only changed fields. The owner and editor can write; the commenter and viewer can read but cannot write. To open the same board in a browser, set the token as the `__Host-mirro-session` cookie, or send `POST /api/eval/browser-session` with the token and matching `Origin` to set that cookie. Then navigate to `/shared/{board_id}`. Use isolated browser contexts for different users.

## What happens on a conflict?

- Each object is a Yjs map keyed by object ID. Different fields merge independently. Concurrent writes to the same scalar converge to Yjs's deterministic winner, not necessarily the most recent wall-clock edit. `Y.Text` merges insertions and deletions at character granularity. A connector attachment and its anchor are one field.
- A board row lock orders committed mutations across services. The API and WebSocket route validate in a private staging document, append a binary update and commit before broadcasting. Compaction replaces the snapshot and covered tail in one transaction. Redis signals peers to advance from PostgreSQL; periodic catch-up repairs missed signals. Named history is separate from compaction. Restore writes a new update instead of rewinding Yjs clocks.
- The browser records its own transactions in a scoped `Y.UndoManager`. Each AI canvas apply publishes one ordinary Yjs update and a durable receipt; only the requester can undo it through the facilitator. Undo reverses the AI batch (not later unrelated edits) and rejects conflicting changes to generated content. Diagram and brief edits can also be redone.
- A board already opened for editing remains editable through a network interruption. IndexedDB retains pending updates if its storage is available. Reopening a closed board still requires reaching the server to check current membership; the app does not cache the whole authenticated web shell for offline startup.

See [the backend API](backend/README.md), [benchmarks](bench/README.md), and [baseline audit](docs/audit.md).
