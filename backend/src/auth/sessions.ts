import { createHash, randomBytes } from 'node:crypto'
import type { Pool } from 'pg'

export const sessionCookie = '__Host-mirro-session'
export const sessionLifetime = 7 * 24 * 60 * 60
export const cookieOptions = { path: '/', httpOnly: true, secure: true, sameSite: 'lax' } as const

export interface User {
  id: string
  email: string
}

function digest(token: string | undefined) {
  return token && /^[A-Za-z0-9_-]{43}$/.test(token)
    ? createHash('sha256').update(token).digest()
    : null
}

export async function issueSession(db: Pool, userId: string, previous?: string) {
  const token = randomBytes(32).toString('base64url')
  await db.query(`
    WITH retired AS (DELETE FROM sessions WHERE token_digest = $1)
    INSERT INTO sessions (token_digest, user_id, expires_at)
    VALUES ($2, $3, CURRENT_TIMESTAMP + $4 * INTERVAL '1 second')
  `, [digest(previous), digest(token), userId, sessionLifetime])
  return token
}

export async function sessionUser(db: Pool, token: string | undefined) {
  const key = digest(token)
  if (!key) return null
  const { rows } = await db.query<User>(`
    SELECT users.id, users.email FROM sessions
    JOIN users ON users.id = sessions.user_id
    WHERE sessions.token_digest = $1 AND sessions.expires_at > CURRENT_TIMESTAMP
  `, [key])
  return rows[0] ?? null
}

export async function revokeSession(db: Pool, token: string | undefined) {
  const key = digest(token)
  if (key) await db.query('DELETE FROM sessions WHERE token_digest = $1', [key])
}
