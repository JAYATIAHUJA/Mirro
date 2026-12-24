import { Link, useRouteError } from 'react-router-dom'

export function Loading() {
  return <main className="workspace-message" role="status"><img src="/favicon.svg" alt="" /><p>Loading Mirro…</p></main>
}

export function MissingBoard() {
  return <main className="workspace-message"><img src="/favicon.svg" alt="" /><h1>Board not found</h1><p>This board may have been deleted or may be stored on another device.</p><Link className="editor-primary workspace-button" to="/">Back to workspace</Link></main>
}

export function RouteError() {
  const error = useRouteError()
  return <main className="workspace-message"><img src="/favicon.svg" alt="" /><h1>Mirro couldn’t open this page</h1><p role="alert">{error instanceof Error ? error.message : 'Your local data could not be opened.'}</p><div className="workspace-message-actions"><Link className="editor-secondary workspace-button" to="/">Back to workspace</Link><button className="editor-primary workspace-button" type="button" onClick={() => window.location.reload()}>Retry</button></div></main>
}
