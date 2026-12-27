import { randomUUID } from 'node:crypto'
import { hash } from '@node-rs/argon2'
import type { Pool } from 'pg'
import { passwordOptions } from './auth/routes.ts'
import { issueSession, revokeSession } from './auth/sessions.ts'
import { createApiObject } from './boards/canvas-model.ts'
import { createCanvasStore } from './boards/canvas-store.ts'

export const demoRoles = ['owner', 'editor', 'commenter', 'viewer'] as const
export const demoEmail = (role: typeof demoRoles[number]) => `${role}@demo.mirro.test`
const workspaceName = 'Mirro demo'

type Item = Record<string, unknown> & { id: string }
const frame = (id: string, x: number, text: string): Item =>
  ({ id, type: 'frame', x, y: 0, w: 380, h: 560, text, fill: '#fffefa', stroke: '#aaa6b4' })
const note = (id: string, x: number, y: number, text: string, fill = '#f6e8b6', frameId?: string): Item =>
  ({ id, type: 'sticky', x, y, w: 160, h: 110, text, fill, ...(frameId ? { frameId } : {}) })
const box = (id: string, x: number, y: number, text: string): Item =>
  ({ id, type: 'rect', x, y, w: 180, h: 90, text, fill: '#eef0ff', stroke: '#5953c8' })
const link = (id: string, from: string, to: string, text = ''): Item => ({
  id, type: 'connector', text, arrowHead: 'end', routing: 'elbow', stroke: '#5953c8', strokeWidth: 2,
  start: { kind: 'bound', targetId: from, anchor: { u: 1, v: 0.5 } },
  end: { kind: 'bound', targetId: to, anchor: { u: 0, v: 0.5 } },
})

const retro: Item[] = [
  frame('went-well', 0, 'Went well'), frame('to-improve', 420, 'To improve'), frame('actions', 840, 'Action items'),
  note('w1', 20, 60, 'Release shipped two days early', '#d8f0d2', 'went-well'),
  note('w2', 200, 60, 'Pairing on the sync bug worked well', '#d8f0d2', 'went-well'),
  note('w3', 20, 200, 'On-call handoff notes were clear', '#d8f0d2', 'went-well'),
  note('i1', 440, 60, 'Flaky end-to-end tests blocked merges', '#f9d9d4', 'to-improve'),
  note('i2', 620, 60, 'CI takes 25 minutes on main', '#f9d9d4', 'to-improve'),
  note('i3', 440, 200, 'Test suite is slow and flaky', '#f9d9d4', 'to-improve'),
  note('i4', 620, 200, 'Why do design reviews happen so late?', '#f9d9d4', 'to-improve'),
  { ...note('a1', 860, 60, 'Action: Quarantine flaky tests; Owner: Priya; Deadline: Friday', '#dfe7fb', 'actions'), h: 160 },
  { ...note('a2', 1040, 60, 'Decision: Review designs before sprint planning', '#dfe7fb', 'actions'), h: 160 },
]
const design: Item[] = [
  box('client', 0, 100, 'Web client'), box('api', 280, 100, 'Checkout API'), box('db', 560, 100, 'Orders database'),
  box('payments', 280, 280, 'Payment provider'),
  link('c1', 'client', 'api', 'HTTPS'), link('c2', 'api', 'db', 'SQL'),
  { ...link('c3', 'api', 'payments', 'charge'), start: { kind: 'bound', targetId: 'api', anchor: { u: 0.5, v: 1 } },
    end: { kind: 'bound', targetId: 'payments', anchor: { u: 0.5, v: 0 } } },
]

/**
 * Creates four demo accounts that share two boards, one per role. Rerunning resets the
 * passwords and leaves existing demo boards and their edits in place.
 */
export async function seedDemo(db: Pool, password: string) {
  if (password.length < 12 || password.length > 128) throw new Error('MIRRO_DEMO_PASSWORD must be 12 to 128 characters')
  const passwordHash = await hash(password, passwordOptions)
  const users = new Map<typeof demoRoles[number], string>()
  for (const role of demoRoles) {
    const { rows: [user] } = await db.query<{ id: string }>(`
      INSERT INTO users (id, email, password_hash) VALUES ($1, $2, $3)
      ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash RETURNING id
    `, [randomUUID(), demoEmail(role), passwordHash])
    users.set(role, user.id)
  }
  const owner = users.get('owner')!
  const existing = await db.query<{ id: string; title: string }>(`
    SELECT b.id, b.title FROM boards b JOIN workspaces w ON w.id = b.workspace_id
    WHERE w.owner_id = $1 AND w.name = $2 ORDER BY b.title
  `, [owner, workspaceName])
  if (existing.rowCount) return { created: false, boards: existing.rows }

  const workspace = randomUUID()
  const boards = [{ id: randomUUID(), title: 'Sprint 42 retro', items: retro },
    { id: randomUUID(), title: 'Checkout system design', items: design }]
  const client = await db.connect()
  try {
    await client.query('BEGIN')
    await client.query('INSERT INTO workspaces (id, owner_id, name) VALUES ($1, $2, $3)', [workspace, owner, workspaceName])
    for (const id of users.values()) {
      await client.query('INSERT INTO workspace_members (workspace_id, user_id) VALUES ($1, $2)', [workspace, id])
    }
    for (const board of boards) {
      await client.query('INSERT INTO boards (id, workspace_id, title) VALUES ($1, $2, $3)', [board.id, workspace, board.title])
      for (const [role, id] of users) if (role !== 'owner') await client.query(
        'INSERT INTO board_grants (workspace_id, board_id, user_id, role) VALUES ($1, $2, $3, $4)', [workspace, board.id, id, role])
    }
    await client.query('COMMIT')
    client.release()
  } catch (error) {
    client.release(true)
    throw error
  }
  // Content goes through the canvas store so it is an ordinary, undoable CRDT update in the board log.
  const store = createCanvasStore(db, () => {})
  const token = await issueSession(db, owner)
  try {
    for (const board of boards) await store.run(board.id, token, 'editCanvas', doc => {
      doc.transact(() => { for (const { id, ...item } of board.items) createApiObject(doc, id, item) })
    })
  } finally {
    store.destroy()
    await revokeSession(db, token)
  }
  return { created: true, boards: boards.map(({ id, title }) => ({ id, title })) }
}
