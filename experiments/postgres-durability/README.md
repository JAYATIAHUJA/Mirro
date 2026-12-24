# PostgreSQL durability experiment

This is a test-only comparison, not a backend or a production adapter. It does not use the existing PostgreSQL service, expose a browser route, import the canvas, or read any workspace data. It runs two independent Node Yjs clients over loopback WebSockets against a Hocuspocus child process. No other service besides PostgreSQL is involved.

## Run

Use Node.js 22.18 or later and a local PostgreSQL installation with `initdb`, `pg_ctl`, and `postgres`. The caller must be allowed to run `initdb` (on Unix, not as root). From the repository root in PowerShell:

```powershell
Set-Location experiments/postgres-durability
$env:MIRRO_PG_BIN = 'C:\Program Files\PostgreSQL\18\bin'
npm.cmd ci
npm.cmd run typecheck
npm.cmd test
```

On Unix, set `MIRRO_PG_BIN` to the absolute bin directory (`pg_config --bindir`) and use `npm` instead of `npm.cmd`. The harness creates a new temporary cluster with a random password and a loopback-only listener, then stops and deletes it on completion. It never uses a caller-supplied database URL.

## What passed

Verified on PostgreSQL 18.4 and Hocuspocus 4.11.0:

| Check | Result |
| --- | --- |
| Debounced `onStoreDocument` control | A flushed baseline survived. A later edit reached the peer and received an acknowledgment, but killing the worker before the scheduled store lost that edit. |
| Incremental `beforeSync` | Acknowledged insertion and deletion survived an abrupt worker kill. A fresh client recovered `ABCE` and identical encoded state without replay from the writers. |
| Database rejection | A real PostgreSQL constraint rejected the insert. The client received a logical room close, not a success acknowledgment; the peer and the database stayed at `ABCDE`. Reconnecting with the retained edit merged it with the peer's deletion to `ABxCE`. |
| Compaction | Error before commit rolled back the snapshot and tail deletion together. On retry, PostgreSQL reported the concurrent append waiting for the compaction transaction. The append was neither broadcast nor acknowledged while blocked. After compaction it was preserved in the tail, and snapshot plus tail reconstructed the exact state after restart. Repeating compaction kept that state unchanged. |

## Recommendation for review

Prefer a small, application-owned PostgreSQL update store and a **commit-before-apply** gate. The experiment awaits PostgreSQL in `beforeSync` for both incremental messages and the reconnect sync response that may carry offline edits. It does not write for read-only connections. After commit, Hocuspocus applies the message and can fan out and acknowledge it. `onLoadDocument` restores the stored snapshot plus ordered tail. The stock debounced store hook is not sufficient for a durability acknowledgment.

The document row locks sequence allocation, loading, and compaction together. Compaction encodes Yjs state, advances the covered sequence, and deletes only covered updates in the same transaction. No SQL canvas-object table exists. The lab appends non-empty Yjs payloads; it does not optimize away repeated non-empty updates.

Before production use, the same write boundary must also cover REST and enforce current permissions. Check the update against the actual document schema and size limits before committing untrusted input; the lab only decodes protocol payloads from synthetic clients. Define how to fence and reload a room when a commit's outcome is ambiguous or a committed update cannot be applied to the live room. The lab does not establish safe multi-replica hosting, database failover, backups, durability through loss of the database itself, or performance at real board sizes. It does not implement authentication, REST routes, browser persistence, or canvas integration.
