import { readFile } from 'node:fs/promises'
import { Pool } from 'pg'

const authMigration = '001_auth'

export function openDatabase(connectionString = process.env.DATABASE_URL) {
  if (!connectionString) throw new Error('DATABASE_URL is required')
  return new Pool({ connectionString, connectionTimeoutMillis: 5000, statement_timeout: 5000 })
}

export async function migrate(db: Pool) {
  const sql = await readFile(new URL('../migrations/001_auth.sql', import.meta.url), 'utf8')
  const client = await db.connect()
  let discard: Error | undefined
  try {
    await client.query('BEGIN')
    await client.query("SELECT pg_advisory_xact_lock(hashtext('mirro-schema-migrations'))")
    await client.query('CREATE TABLE IF NOT EXISTS mirro_migrations (id text PRIMARY KEY)')
    const existing = await client.query('SELECT id FROM mirro_migrations WHERE id = $1', [authMigration])
    if (!existing.rowCount) {
      await client.query(sql)
      await client.query('INSERT INTO mirro_migrations(id) VALUES ($1)', [authMigration])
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
  const result = await db.query('SELECT id FROM mirro_migrations WHERE id = $1', [authMigration])
  if (!result.rowCount) throw new Error('Run the backend migrations before starting the server')
}
