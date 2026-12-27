# Mirro evaluation audit

Baseline: `0f9084f` (the shared cited-brief release).

| Brief | What the baseline actually does | Gap |
| --- | --- | --- |
| M1 | Fastify checks sessions, workspace membership, board roles and share links. The local and shared workspaces are separate. | Verify browser access using the evaluator identities, not just HTTP access. |
| M2 | Konva's local editor supports the full toolset. The shared editor reuses its renderer but disables tool creation except “Add note.” | Expose the tools and scoped undo/redo on the shared CRDT. |
| M3 | Signed-in clients use Yjs. The backend test covers a live writer, read-only client and an in-memory reconnect. A separate lab demonstrates cursor awareness. | Shared named cursors, durable browser drafts, offline editing, and a 10-editor integration check. |
| M4 | PostgreSQL stores an update tail and compacts it every 64 writes. It restores the head on server restart. | Named historical versions with restore; measure the shared 2,000-object path, not just the local board. |
| M5 | Object threads, mentions, an inbox and server-sent invalidations already exist. | Keep them working through canvas edits, history, and multiple replicas. |
| M6 | A leased PostgreSQL queue calls Ollama for clustering, diagrams and cited briefs. Users review and apply edits through the durable CRDT. | Confirm the real model path, make the worker independently runnable, and improve undo/redo consistency. |
| G1/G2 | The local sample and Konva culling are not shared templates or a shared-board benchmark. | Shared export and templates; measure shared panning. |
| Bonuses | No voice transcription, system-design critique, or Redis-backed rooms in the product. | Add each without sending board or microphone data to a closed model. |
| Evaluation | REST uses the shared Yjs document and checks bearer tokens. | The gate also requires `NODE_ENV=test`; evaluated connector creates and patches don't use the documented geometry; browsers have no documented route/token handoff. |

The existing public repository was created on 2026-12-24. The brief does not specify its unlock timestamp, so the relative-date requirement cannot be confirmed from the repository alone.
