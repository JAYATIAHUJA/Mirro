import { useEffect, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { api, ApiError, type Board, type User } from './api'
import { DiscussionBoard } from './DiscussionBoard'
import './discussions.css'

type Workspace = { id: string; name: string; role: 'owner' | 'member' }

const tokenPattern = /^[A-Za-z0-9_-]{43}$/

// Evaluation tokens from POST /api/eval/session can open a board directly: /shared/{id}?token=… or #token=….
function takeLinkToken(search: string, hash: string) {
  const query = new URLSearchParams(search), fragment = new URLSearchParams(hash.slice(1))
  const token = query.get('token') ?? fragment.get('token')
  if (!token) return null
  query.delete('token')
  fragment.delete('token')
  const rest = (query.size ? `?${query}` : '') + (fragment.size ? `#${fragment}` : '')
  return { token: tokenPattern.test(token) ? token : '', rest }
}

export default function SharedBoard() {
  const { boardId } = useParams()
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const sharedToken = new URLSearchParams(hash.slice(1)).get('share')
  const linkToken = takeLinkToken(search, hash)
  const [user, setUser] = useState<User | null>()
  const [error, setError] = useState('')
  const handoff = linkToken?.token
  const remainder = linkToken?.rest
  useEffect(() => {
    if (remainder === undefined) return
    const abort = new AbortController()
    const done = (message = '') => {
      if (abort.signal.aborted) return
      setError(message)
      void navigate(pathname + remainder, { replace: true })
    }
    if (!handoff) { done('This board link has an invalid token.'); return () => abort.abort() }
    void fetch('/api/eval/browser-session', {
      method: 'POST', credentials: 'same-origin', signal: abort.signal, headers: { Authorization: `Bearer ${handoff}` },
    }).then(response => done(response.ok ? '' : 'This board link has expired or is not enabled on this server.'))
      .catch(() => done('This board link could not be opened.'))
    return () => abort.abort()
  }, [handoff, remainder, pathname, navigate])
  useEffect(() => {
    if (remainder !== undefined) return
    const abort = new AbortController()
    void api<{ user: User }>('/auth/session', 'GET', undefined, abort.signal).then(result => setUser(result.user)).catch(reason => {
      if (abort.signal.aborted) return
      if (reason instanceof ApiError && reason.status === 401) setUser(null)
      else setError('The shared workspace is unavailable.')
    })
    return () => abort.abort()
  }, [remainder])

  if (user && boardId && remainder === undefined) return <DiscussionBoard key={`${boardId}:${user.id}`} boardId={boardId} user={user} />
  return <main className="shared-home">
    <Link to="/">← Local boards</Link>
    <h1>Shared boards</h1>
    {error && <p role="alert">{error}</p>}
    {user === undefined && !error && <p role="status">{remainder === undefined ? 'Checking your session…' : 'Opening board link…'}</p>}
    {user === null && <SignIn onLogin={setUser} />}
    {user && sharedToken && <RedeemShare token={sharedToken} />}
    {user && <SharedList user={user} onLogout={() => setUser(null)} />}
  </main>
}

function RedeemShare({ token }: { token: string }) {
  const navigate = useNavigate()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  return <section className="shared-card">
    <h2>Join a shared board</h2>
    <p>Continue to accept board access for the account you are signed in to.</p>
    {error && <p role="alert">{error}</p>}
    <button type="button" className="editor-primary" disabled={busy} onClick={() => {
      setBusy(true)
      setError('')
      void api<{ board_id: string }>('/shares/redeem', 'POST', { token })
        .then(({ board_id }) => navigate(`/shared/${board_id}`, { replace: true }))
        .catch(reason => setError(reason.status === 404 ? 'This link has expired, was revoked, or belongs to another account.' : reason.message))
        .finally(() => setBusy(false))
    }}>Join board</button>
  </section>
}

function SignIn({ onLogin }: { onLogin: (user: User) => void }) {
  const [register, setRegister] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const credentials = { email: form.get('email'), password: form.get('password') }
    setBusy(true)
    setError('')
    try {
      if (register) await api('/auth/register', 'POST', credentials)
      onLogin((await api<{ user: User }>('/auth/login', 'POST', credentials)).user)
    } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }
  return <form className="shared-form" onSubmit={event => void submit(event)}>
    <p>Sign in to open your collaborative boards.</p>
    <label>Email <input name="email" type="email" autoComplete="email" maxLength={254} required /></label>
    <label>Password <input name="password" type="password" autoComplete={register ? 'new-password' : 'current-password'} minLength={register ? 12 : 1} maxLength={128} required /></label>
    {error && <p role="alert">{error}</p>}
    <button className="editor-primary" disabled={busy}>{register ? 'Create account' : 'Sign in'}</button>
    <button type="button" className="editor-secondary" disabled={busy} onClick={() => { setRegister(!register); setError('') }}>
      {register ? 'Use an existing account' : 'Create an account'}
    </button>
  </form>
}

function SharedList({ user, onLogout }: { user: User; onLogout: () => void }) {
  const [workspaces, setWorkspaces] = useState<(Workspace & { boards: Board[] })[]>([])
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  useEffect(() => {
    const abort = new AbortController()
    void api<{ workspaces: Workspace[] }>('/workspaces', 'GET', undefined, abort.signal).then(({ workspaces }) =>
      Promise.all(workspaces.map(async workspace => ({
        ...workspace, ...await api<{ boards: Board[] }>(`/workspaces/${workspace.id}/boards`, 'GET', undefined, abort.signal),
      })))).then(setWorkspaces).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [])

  async function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setBusy(true)
    setError('')
    try {
      let id = String(form.get('workspace') ?? '')
      if (!id) id = (await api<{ workspace: Workspace }>('/workspaces', 'POST', { name: form.get('name') })).workspace.id
      const result = await api<{ board: Board }>(`/workspaces/${id}/boards`, 'POST', { title: form.get('title') })
      void navigate(`/shared/${result.board.id}`)
    } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }
  const [workspace, selectWorkspace] = useState('')
  return <section>
    <p>{user.email} <button className="editor-secondary" onClick={() => void api('/auth/logout', 'POST').then(onLogout).catch(reason => setError(reason.message))}>Sign out</button></p>
    <details><summary>Account ID for invitations</summary><code>{user.id}</code></details>
    {error && <p role="alert">{error}</p>}
    {workspaces.map(group => <section className="shared-card" key={group.id}>
      <h2>{group.name}</h2>
      {group.boards.length ? <ul>{group.boards.map(board => <li key={board.id}>
        <Link to={`/shared/${board.id}`}>{board.title}</Link> <small>{board.role}</small>
      </li>)}</ul> : <p>No shared boards here yet.</p>}
    </section>)}
    <form className="shared-form shared-card" onSubmit={event => void create(event)}>
      <h2>New shared board</h2>
      <label>Workspace <select name="workspace" value={workspace} onChange={event => selectWorkspace(event.target.value)}>
        <option value="">New workspace</option>
        {workspaces.filter(group => group.role === 'owner').map(group => <option value={group.id} key={group.id}>{group.name}</option>)}
      </select></label>
      {!workspace && <label>Workspace name <input name="name" maxLength={120} required /></label>}
      <label>Board title <input name="title" maxLength={120} required /></label>
      <button className="editor-primary" disabled={busy}>Create board</button>
    </form>
  </section>
}
