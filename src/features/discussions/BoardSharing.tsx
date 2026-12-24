import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

type Share = {
  id: string; kind: 'invitation' | 'link'; role: string; recipient_id: string | null
  expires_at: string; revoked_at: string | null; used_at: string | null
}

function status(share: Share) {
  if (share.revoked_at) return 'Revoked'
  if (share.used_at) return 'Used'
  return Date.parse(share.expires_at) <= Date.now() ? 'Expired' : 'Active'
}

export function BoardSharing({ boardId }: { boardId: string }) {
  const path = `/boards/${boardId}/shares`
  const [kind, setKind] = useState<Share['kind']>('link')
  const [shares, setShares] = useState<Share[]>([])
  const [issued, setIssued] = useState<{ id: string; url: string }>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    void api<{ shares: Share[] }>(path, 'GET', undefined, abort.signal).then(data => {
      if (!abort.signal.aborted) setShares(data.shares)
    }).catch(reason => { if (!abort.signal.aborted) setError(reason.message) })
    return () => abort.abort()
  }, [path])

  async function run(work: () => Promise<void>) {
    setBusy(true)
    setError('')
    try { await work() } catch (reason) { setError((reason as Error).message) } finally { setBusy(false) }
  }

  function create(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    void run(async () => {
      const result = await api<{ share: Share; url: string }>(path, 'POST', {
        kind, role: form.get('role'), expires_in_hours: Number(form.get('lifetime')),
        ...(kind === 'invitation' ? { recipient_id: String(form.get('recipient') ?? '').trim().toLowerCase() } : {}),
      })
      setShares(current => [result.share, ...current].slice(0, 100))
      setIssued({ id: result.share.id, url: result.url })
    })
  }

  return <>
    <h2>Sharing</h2>
    <p>People must sign in to join. Only invitations are restricted to a specific account.</p>
    {error && <p role="alert" className="discussion-error">{error}</p>}
    <form className="discussion-composer" onSubmit={create}>
      <label>Access type <select value={kind} onChange={event => setKind(event.target.value as Share['kind'])}>
        <option value="link">Reusable link</option><option value="invitation">Account invitation</option>
      </select></label>
      {kind === 'invitation' && <label>Recipient account ID <input name="recipient" required maxLength={36} /></label>}
      <label>Board role <select name="role">
        <option value="viewer">Viewer</option><option value="commenter">Commenter</option><option value="editor">Editor</option>
      </select></label>
      <label>Expires in <select name="lifetime" defaultValue="24">
        <option value="1">1 hour</option><option value="24">1 day</option><option value="168">7 days</option>
      </select></label>
      <button type="submit" disabled={busy} className="editor-primary discussion-button">Create {kind === 'link' ? 'link' : 'invitation'}</button>
    </form>
    {issued && <label className="discussion-share-url">Copy this URL now. It will not be shown again.
      <input aria-label="Share URL" readOnly value={issued.url} onFocus={event => event.currentTarget.select()} />
    </label>}
    {!shares.length && <p>No share links or invitations yet.</p>}
    {shares.map(share => <div className="discussion-item" key={share.id}>
      <div><strong>{share.kind === 'link' ? 'Link' : 'Invitation'} · {share.role}</strong><br />
        <small>{status(share)} · {new Date(share.expires_at).toLocaleDateString()}</small></div>
      {status(share) === 'Active' && <button type="button" className="editor-secondary discussion-button" disabled={busy} onClick={() => void run(async () => {
        await api(`${path}/${share.id}`, 'DELETE')
        setShares(current => current.map(item => item.id === share.id ? { ...item, revoked_at: new Date().toISOString() } : item))
        if (issued?.id === share.id) setIssued(undefined)
      })}>Revoke</button>}
    </div>)}
    <p>Revoking a link stops new redemptions. It does not remove access already granted.</p>
  </>
}
