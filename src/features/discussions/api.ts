export type Role = 'owner' | 'editor' | 'commenter' | 'viewer'
export interface Board { id: string; title: string; role: Role }
export interface User { id: string; email: string }
export interface Member { id: string; label: string; role: Role }
export interface Thread {
  id: string; object_id: string; author_id: string; object_deleted: boolean; resolved_at: string | null
}
export interface Message { id: string; author_id: string; body: string; mention_ids: string[] }
export interface Notice {
  board_id: string; thread_id: string; object_id: string; message_id: string
  kind: 'mention' | 'reply'; read_at: string | null
}
export interface Page { next_before: string | null }
export type Threads = Page & { threads: Thread[] }
export type Detail = Page & { thread: Thread; messages: Message[] }
export type Inbox = Page & { notifications: Notice[]; unread_count: number }

export class ApiError extends Error {
  status: number
  code?: string
  constructor(status: number, code?: string) {
    super(status === 401 ? 'Please sign in again.' : status === 403 ? 'You do not have permission for this action.'
      : status === 404 ? 'This item is no longer available.' : status === 409 ? 'This action conflicts with a recent change.'
      : 'Mirro could not complete the request. Try again.')
    this.status = status
    this.code = code
  }
}

export async function api<T>(path: string, method = 'GET', body?: object, signal?: AbortSignal): Promise<T> {
  const response = await fetch(`/api${path}`, {
    method, signal, credentials: 'same-origin',
    headers: body ? { 'Content-Type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  })
  if (!response.ok) {
    const error = await response.json().catch(() => null)
    throw new ApiError(response.status, typeof error?.code === 'string' ? error.code : undefined)
  }
  return response.status === 204 ? undefined as T : response.json()
}

export function older(cursor: string | null) {
  return cursor ? `?before=${encodeURIComponent(cursor)}` : ''
}
