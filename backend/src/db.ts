import { readFile } from 'node:fs/promises'
import { Pool } from 'pg'

const migrations = ['001_auth', '002_boards', '003_canvas', '004_discussions', '005_sharing', '006_ai_jobs', '007_ai_clustering', '008_ai_diagrams', '009_board_versions', '010_ai_critique'] as const

export function openDatabase(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is required')
  return new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 5000 })
}

export async function migrate(db: Pool) {
  const client = await db.connect()
  let discard: Error | undefined
  try {
    await client.query('BEGIN')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('mirro-schema-migrations'))")
    await client.query('CREATE TABLE IF NOT EXISTS mirro_migrations (id text PRIMARY KEY)')
    const { rows } = await client.query<{ id: string }>('SELECT id FROM mirro_migrations')
    const applied = new Set(rows.map(row => row.id))
    for (const id of migrations) {
      if (applied.has(id)) continue
      await client.query(await readFile(new URL(`../migrations/${id}.sql`, import.meta.url), 'utf8'))
      await client.query('INSERT INTO mirro_migrations(id) VALUES ($1)', [id])
    }
    await client.query('COMMIT')
  } catch (error) {
    try { await client.query('ROLLBACK') } catch {
      discard = new Error('Migration rollback failed')
    }
    throw error
  } finally {
    client.release(discard)
  }
}

export async function requireSchema(db: Pool) {
  const result = await db.query('SELECT id FROM mirro_migrations WHERE id = ANY($1::text[])', [migrations])
  if (result.rowCount !== migrations.length) throw new Error('Run the backend migrations before starting the server')
}
