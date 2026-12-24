import type { Pool } from 'pg'

export const grantRoles = ['editor', 'commenter', 'viewer'] as const
export type GrantRole = typeof grantRoles[number]
export type BoardRole = 'owner' | GrantRole
export type BoardAction = 'read' | 'editCanvas' | 'writeDiscussion' | 'manage'
export type Queryable = Pick<Pool, 'query'>

export interface BoardAccess {
  id: string
  workspace_id: string
  title: string
  role: BoardRole
}

export const boardAccessSelect = `
  SELECT b.id, b.workspace_id, b.title,
    CASE WHEN w.owner_id = $1 THEN 'owner' ELSE g.role END AS role
  FROM boards b
  JOIN workspaces w ON w.id = b.workspace_id
  LEFT JOIN board_grants g ON g.board_id = b.id AND g.user_id = $1
  WHERE (w.owner_id = $1 OR g.user_id IS NOT NULL)
`

export async function boardAccess(db: Queryable, userId: string, boardId: string) {
  const { rows } = await db.query<BoardAccess>(`${boardAccessSelect} AND b.id = $2`, [userId, boardId])
  return rows[0] ?? null
}

export function allows(role: BoardRole | undefined, action: BoardAction): boolean {
  if (!role) return false
  switch (action) {
    case 'read': return true
    case 'editCanvas': return role === 'owner' || role === 'editor'
    case 'writeDiscussion': return role !== 'viewer'
    case 'manage': return role === 'owner'
  }
}
