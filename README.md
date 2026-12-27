# Mirro

Mirro is a collaborative whiteboard for retrospectives, brainstorming and system design. Open **Shared boards** for server-backed collaboration; **Local boards** are a separate workspace stored on the current device.

- **Canvas:** shapes, frames, text, sticky notes, connectors, per-editor undo/redo, editable templates, and PNG/SVG/PDF export.
- **Collaboration:** named cursors, Yjs sync, IndexedDB-backed drafts, workspace and board permissions, time-limited share links, and object discussions with mentions and an inbox.
- **History:** PostgreSQL snapshots and update logs, automatic checkpoints, named versions, and owner-only restore.
- **Facilitator:** private, asynchronous proposals for clustering, diagrams, cited summaries with action items, and architecture critique. Apply the first three to the shared canvas or publish critique findings as discussion threads.
- **Services:** Caddy/static frontend, Fastify API, two realtime replicas, PostgreSQL, Redis Pub/Sub, a separate AI worker and Ollama, and optional Whisper transcription.

## Run the stack

Copy the settings below into an untracked `.env`. Use a generated URL-safe password, not the example placeholder.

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
