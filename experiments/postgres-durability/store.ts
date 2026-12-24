import { Pool, type PoolClient } from 'pg'
import * as Y from 'yjs'

export function openPool() {
  return new Pool({
    host: '127.0.0.1',
    port: Number(process.env.MIRRO_PG_PORT),
    user: 'mirro_test',
    database: 'postgres',
    password: process.env.MIRRO_PG_PASSWORD,
    ssl: false,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  })
}

export async function initialize(pool: Pool) {
  await pool.query(`
    CREATE TABLE documents (
      id text PRIMARY KEY,
      next_seq bigint NOT NULL DEFAULT 1,
      covered_seq bigint NOT NULL DEFAULT 0,
      snapshot bytea,
      CHECK (covered_seq < next_seq)
    );
    CREATE TABLE updates (
      document_id text NOT NULL REFERENCES documents(id),
      seq bigint NOT NULL,
      body bytea NOT NULL,
      PRIMARY KEY (document_id, seq)
    );
  `)
}

async function withDocument<T>(pool: Pool, id: string, work: (db: PoolClient) => Promise<T>) {
  const db = await pool.connect()
  let discard: Error | undefined
  try {
    await db.query('BEGIN')
    await db.query('SET LOCAL synchronous_commit = on')
    await db.query('INSERT INTO documents(id) VALUES($1) ON CONFLICT DO NOTHING', [id])
    await db.query('SELECT id FROM documents WHERE id = $1 FOR UPDATE', [id])
    const result = await work(db)
    await db.query('COMMIT')
    return result
  } catch (error) {
    try { await db.query('ROLLBACK') } catch (failure) {
      discard = failure instanceof Error ? failure : new Error('Rollback failed')
    }
    throw error
  } finally {
    db.release(discard)
  }
}

async function readLocked(db: PoolClient, id: string) {
  const { rows: [head] } = await db.query<{ snapshot: Buffer | null, covered_seq: string, next_seq: string }>(
    'SELECT snapshot, covered_seq, next_seq FROM documents WHERE id = $1', [id],
  )
  const { rows } = await db.query<{ body: Buffer }>(
    'SELECT body FROM updates WHERE document_id = $1 AND seq > $2 ORDER BY seq', [id, head.covered_seq],
  )
  return { head, bodies: [head.snapshot, ...rows.map(row => row.body)].filter(body => body !== null) }
}

export async function load(pool: Pool, id: string, doc: Y.Doc) {
  const { bodies } = await withDocument(pool, id, db => readLocked(db, id))
  for (const body of bodies) Y.applyUpdate(doc, body)
}

export async function append(pool: Pool, id: string, bytes: Uint8Array) {
  const decoded = Y.decodeUpdate(bytes)
  if (!decoded.structs.length && !decoded.ds.clients.size) return
  await withDocument(pool, id, async db => {
    const { rows: [row] } = await db.query<{ seq: string }>(
      'UPDATE documents SET next_seq = next_seq + 1 WHERE id = $1 RETURNING next_seq - 1 AS seq', [id],
    )
    await db.query('INSERT INTO updates(document_id, seq, body) VALUES($1, $2, $3)', [id, row.seq, Buffer.from(bytes)])
  })
}

export async function compact(pool: Pool, id: string, beforeCommit?: () => Promise<void>) {
  return withDocument(pool, id, async db => {
    const { head, bodies } = await readLocked(db, id)
    const covered = (BigInt(head.next_seq) - 1n).toString()
    const doc = new Y.Doc()
    try {
      for (const body of bodies) Y.applyUpdate(doc, body)
      const bytes = Buffer.from(Y.encodeStateAsUpdate(doc))
      await db.query('UPDATE documents SET snapshot = $2, covered_seq = $3 WHERE id = $1', [id, bytes, covered])
      await db.query('DELETE FROM updates WHERE document_id = $1 AND seq <= $2', [id, covered])
      await beforeCommit?.()
      return covered
    } finally {
      doc.destroy()
    }
  })
}

export async function stockSnapshot(pool: Pool, id: string, doc: Y.Doc) {
  await withDocument(pool, id, async db => {
    await db.query('UPDATE documents SET snapshot = $2 WHERE id = $1', [id, Buffer.from(Y.encodeStateAsUpdate(doc))])
  })
}
