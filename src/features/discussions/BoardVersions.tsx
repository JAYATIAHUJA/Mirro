import { useEffect, useState, type FormEvent } from 'react'
import { api } from './api'

type Version = { id: string; label: string; kind: string; created_at: string }

export function BoardVersions({ boardId, canSave, canRestore, ready }: {
  boardId: string; canSave: boolean; canRestore: boolean; ready: boolean
}) {
  const path = `/boards/${boardId}/versions`
  const [versions, setVersions] = useState<Version[]>([])
  const [pendingRestore, setPendingRestore] = useState<Version>()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    void api<{ versions: Version[] }>(path, 'GET', undefined, abort.signal)
      .then(data => setVersions(data.versions)).catch(error => { if (!abort.signal.aborted) setMessage(error.message) })
    return () => abort.abort()
  }, [path, revision])
  async function act(work: () => Promise<void>) {
    setBusy(true)
    setMessage('')
    try { await work(); refresh(n => n + 1) }
    catch (error) { setMessage((error as Error).message) }
    finally { setBusy(false) }
  }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const label = String(new FormData(form).get('label')).trim()
    if (!ready || !label || busy) return
    void act(async () => { await api(path, 'POST', { label }); form.reset(); setMessage('Version saved.') })
  }
  return <>
    <h2>Board history</h2>
    <p className="discussion-context">Restoring a version updates the shared canvas and saves the current state first.</p>
    {canSave && <form className="discussion-composer" onSubmit={save}>
      <label>Version name <input name="label" maxLength={120} required /></label>
      <button type="submit" className="editor-secondary discussion-button" disabled={!ready || busy}>Save version</button>
    </form>}
    {message && <p role="status">{message}</p>}
    {pendingRestore && <section className="shared-card" aria-label="Confirm restore">
      <p>Restore “{pendingRestore.label}” for everyone?</p>
      <button type="button" className="editor-secondary discussion-button" disabled={!ready || busy} onClick={() => {
        void act(async () => {
          const result = await api<{ restored: boolean }>(`${path}/${pendingRestore.id}/restore`, 'POST')
          setPendingRestore(undefined)
          setMessage(result.restored ? 'Version restored.' : 'The canvas already matches this version.')
        })
      }}>Restore version</button>{' '}
      <button type="button" className="editor-secondary discussion-button" disabled={busy} onClick={() => setPendingRestore(undefined)}>Cancel</button>
    </section>}
    {!versions.length && <p>No versions yet.</p>}
    {versions.map(version => <div className="discussion-item" key={version.id}>
      <div><strong>{version.label}</strong><br /><small><time dateTime={version.created_at}>{new Date(version.created_at).toLocaleString()}</time></small></div>
      {canRestore && <button className="editor-secondary discussion-button" type="button" disabled={!ready || busy}
        aria-label={`Restore ${version.label}`} onClick={() => setPendingRestore(version)}>Restore</button>}
    </div>)}
  </>
}
