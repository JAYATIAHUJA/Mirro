import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from './api'

type Job = {
  id: string
  kind: 'summary' | 'cluster' | 'diagram' | 'critique'
  applied: boolean
  undone_at: string | null
  edit_revision: number
  status: 'queued' | 'running' | 'completed' | 'failed'
  attempt: number
  selected_ids: string[]
  result: { summary: string; source_ids: string[]; included: number; omitted: number; shortened: number }
    | Brief
    | { themes: { label: string; note_ids: string[] }[] }
    | { findings: { object_id: string; comment: string }[] }
    | { title: string; nodes: { id: string; label: string }[]; edges: { from: string; to: string; label: string }[] } | null
  error_code: string | null
}
type Citation = { object_id: string; quote: string }
type Claim = { text: string; evidence: Citation[]; owner?: string | null; deadline?: string | null }
type Brief = {
  executive_summary: Claim[]; themes: Claim[]; decisions: Claim[]; open_questions: Claim[]; action_items: Claim[]
  included: number; omitted: number; shortened: number
}
const briefSections = [
  ['executive_summary', 'Executive summary'], ['themes', 'Discussion themes'], ['decisions', 'Recorded decisions'],
  ['open_questions', 'Open questions and unresolved issues'], ['action_items', 'Action items'],
] as const
type Jobs = { enabled: boolean; engine?: 'model' | 'rules' | null; jobs: Job[] }
type Submission = { request_id: string; selected_ids: string[]; kind: Job['kind']; prompt?: string }
const active = (job: Job) => job.status === 'queued' || job.status === 'running'
const failures: Record<string, string> = {
  provider_unavailable: 'The model server could not finish this request. Check that it is running, then try again.',
  provider_configuration: 'The model is unavailable or misconfigured. Ask your administrator to check the model server.',
  invalid_output: 'The model did not return a valid result. Try a simpler prompt or smaller selection.',
  timed_out: 'The model took too long. Try a smaller selection or ask your administrator about a faster model.',
  queue_expired: 'The request waited too long in the queue. Try again.',
  worker_interrupted: 'Processing was interrupted too many times. Try again.',
  access_changed: 'Your board permissions changed before processing finished.',
}
const submissionErrors: Record<string, string> = {
  ai_disabled: 'The AI facilitator is not configured on this server.',
  request_changed: 'The job input changed. Submit a new request.',
  invalid_prompt: 'Enter a diagram description of up to 900 characters.',
  job_active: 'You already have an active AI job. Wait for it to finish before starting another.',
  job_limit: 'You have reached the hourly AI job limit. Try again later.',
  selection_changed: 'Some selected objects are not on the saved board. Wait for sync and select them again.',
  empty_context: 'There is no saved text in this scope to summarize.',
  select_sticky_notes: 'Select at least two sticky notes with text.',
  selection_too_large: 'The notes contain too much text for one clustering job. Try a smaller selection.',
}

function jobStatus(job: Job) {
  const title = job.kind === 'diagram' ? 'Diagram' : job.kind === 'cluster' ? 'Clustering' : job.kind === 'critique' ? 'Critique' : 'Brief'
  switch (job.status) {
    case 'queued': return job.attempt ? 'Waiting to retry' : 'Queued'
    case 'running': return `${title} in progress (attempt ${job.attempt} of 3)`
    case 'completed': return job.undone_at ? `${title} undone` : job.applied ? `${title} applied` : `${title} ready`
    case 'failed': return `${title} failed`
  }
}

export function AiFacilitator({ boardId, selection, stickySelection, ready, onFocus }: {
  boardId: string; selection: string[]; stickySelection: boolean; ready: boolean; onFocus: (id: string) => boolean
}) {
  const path = `/boards/${boardId}/ai-jobs`
  const [data, setData] = useState<Jobs>()
  const [requestError, setRequestError] = useState('')
  const [pollError, setPollError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [revision, refresh] = useState(0)
  const [prompt, setPrompt] = useState('')
  const lastRequest = useRef<Submission | undefined>(undefined)
  const inFlight = useRef<AbortController | undefined>(undefined)

  useEffect(() => () => inFlight.current?.abort(), [])
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    let timer: ReturnType<typeof setTimeout>
    async function poll(retry = false) {
      try {
        const result = await api<Jobs>(path, 'GET', undefined, signal)
        if (signal.aborted) return
        setData(result)
        setPollError('')
        if (result.enabled && result.jobs.some(active)) timer = setTimeout(() => void poll(true), 2000)
      } catch (error) {
        if (signal.aborted) return
        const denied = error instanceof ApiError && [401, 403, 404].includes(error.status)
        if (denied) setData(undefined)
        setPollError((error as Error).message)
        if (retry && !denied) timer = setTimeout(() => void poll(true), 5000)
      }
    }
    void poll()
    return () => { controller.abort(); clearTimeout(timer) }
  }, [path, revision])

  async function submit(kind: Job['kind'], wholeBoard = false) {
    if (inFlight.current) return
    const ids = kind === 'diagram' || wholeBoard ? [] : [...selection].sort()
    const description = kind === 'diagram' ? prompt.trim() : undefined
    const body = lastRequest.current?.kind === kind && lastRequest.current.prompt === description
      && JSON.stringify(lastRequest.current.selected_ids) === JSON.stringify(ids)
      ? lastRequest.current : { request_id: crypto.randomUUID(), selected_ids: ids, kind, prompt: description }
    lastRequest.current = body
    const controller = new AbortController()
    inFlight.current = controller
    setSubmitting(true)
    setRequestError('')
    setNotice('')
    try {
      const response = await fetch(`/api${path}`, {
        method: 'POST', credentials: 'same-origin', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      })
      const payload = await response.json()
      if (controller.signal.aborted) return
      if (!response.ok) {
        if (response.status < 500) lastRequest.current = undefined
        if ([401, 403, 404].includes(response.status)) setData(undefined)
        if (payload.code === 'job_active') refresh(value => value + 1)
        throw new Error((Object.hasOwn(submissionErrors, payload.code) ? submissionErrors[payload.code] : undefined)
          || new ApiError(response.status).message)
      }
      lastRequest.current = undefined
      const job: Job = payload.job
      setData(old => ({ ...old, enabled: true, jobs: [job, ...(old?.jobs ?? []).filter(other => other.id !== job.id)] }))
      refresh(value => value + 1)
    } catch (error) {
      if (!controller.signal.aborted) setRequestError(error instanceof TypeError
        ? 'The server could not be reached. Try again to check whether it received the request.' : (error as Error).message)
    } finally {
      if (inFlight.current === controller) inFlight.current = undefined
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  async function edit(job: Job, action: 'apply' | 'undo' | 'redo') {
    if (inFlight.current) return
    const controller = new AbortController()
    inFlight.current = controller
    setSubmitting(true)
    setRequestError('')
    try {
      if (job.kind === 'critique') {
        await api(`/boards/${boardId}/ai-critiques/${job.id}/publish`, 'POST', undefined, controller.signal)
        if (!controller.signal.aborted) {
          setNotice('AI critique published as object discussions.')
          refresh(n => n + 1)
        }
        return
      }
      const resource = job.kind === 'diagram' ? 'ai-diagrams' : job.kind === 'summary' ? 'ai-briefs' : null
      const editPath = resource ? `/boards/${boardId}/${resource}/${job.id}/${action}` : `${path}/${job.id}/${action}`
      const result = await api<{ applied: boolean; undone: boolean; edit_revision?: number }>(
        editPath, 'POST', resource ? { revision: job.edit_revision } : undefined, controller.signal)
      if (controller.signal.aborted) return
      setData(old => old && ({ ...old, jobs: old.jobs.map(item => item.id === job.id
        ? { ...item, applied: result.applied, undone_at: result.undone ? new Date().toISOString() : null,
          edit_revision: result.edit_revision ?? item.edit_revision } : item) }))
      if (action !== 'undo' && !result.undone) setNotice('Added to the shared canvas.')
      else setNotice('')
      refresh(n => n + 1)
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error instanceof ApiError && error.status === 409) refresh(n => n + 1)
        setRequestError(error instanceof ApiError && error.status === 409
        ? error.code === 'stale_sources' ? 'Cited source text changed or was deleted. Generate a new brief before inserting it.'
          : job.kind !== 'cluster' ? 'The generated content or its history changed. This action would conflict with another edit.'
          : action === 'apply' ? 'The selected notes changed or were deleted. Run clustering again.'
          : 'The grouped layout changed. Undo would overwrite another edit.'
        : error instanceof ApiError && error.status === 422
          ? 'There is no room to place this content, or the board is full.' : (error as Error).message)
      }
    } finally {
      if (inFlight.current === controller) inFlight.current = undefined
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  const busy = !ready || submitting || Boolean(data?.jobs.some(active))
  const focus = (id: string) => setNotice(onFocus(id) ? '' : 'That object is not on the canvas yet or was deleted.')
  const history = (job: Job, title: string, frameId: string, applyLabel: string) => (
    <div className="discussion-tags">
      <button type="button" className="editor-primary discussion-button" disabled={!ready || submitting}
        onClick={() => void edit(job, job.undone_at ? 'redo' : job.applied ? 'undo' : 'apply')}>
        {job.undone_at ? `Redo ${title}` : job.applied ? `Undo ${title}` : applyLabel}
      </button>
      {job.applied && !job.undone_at && <button type="button" className="editor-secondary discussion-button"
        onClick={() => focus(frameId)}>Show {title}</button>}
    </div>
  )
  return <>
    <h2>AI facilitator</h2>
    <p>Summarize the board, group sticky notes, or generate an editable diagram. Proposals are private until you apply them.</p>
    <p className="discussion-context">Context: {selection.length ? `${selection.length} selected ${selection.length === 1 ? 'object' : 'objects'}` : 'Board excerpt'}. {data?.engine === 'rules' ? 'Saved object text is processed on this server.' : 'Saved object text is sent to the configured model.'}</p>
    {selection.length > 16 && <p>Select up to 16 objects.</p>}
    {!ready && <p>Wait for the canvas to catch up before submitting.</p>}
    {!data && !pollError && <p role="status">Loading AI jobs…</p>}
    {data && !data.enabled && <p>The AI facilitator is not configured on this server.</p>}
    {data?.engine === 'rules' && <p className="discussion-context" role="note">No language model is configured, so the built-in rules engine answers:
      keyword clustering, pattern-based diagrams, quoted summaries and checklist critiques. Set MIRRO_AI_MODEL to use Qwen2.5.</p>}
    {pollError && <p role="alert">{pollError} <button type="button" onClick={() => refresh(value => value + 1)}>Refresh jobs</button></p>}
    {requestError && <p role="alert">{requestError}</p>}
    {data?.enabled && <>
      <div className="discussion-tags">
        <button type="button" className="editor-primary discussion-button"
          disabled={busy} onClick={() => void submit('summary', true)}>Summarize board</button>
        <button type="button" className="editor-secondary discussion-button"
          disabled={busy || selection.length > 16} onClick={() => void submit('critique')}>Critique system design</button>
        {selection.length > 0 && <button type="button" className="editor-primary discussion-button"
          disabled={busy || selection.length > 16} onClick={() => void submit('summary')}>Summarize selection</button>}
        <button type="button" className="editor-secondary discussion-button"
          disabled={busy || !stickySelection || selection.length < 2 || selection.length > 16} onClick={() => void submit('cluster')}>
          Cluster with AI
        </button>
      </div>
      <p>Shift-click to select 2–16 sticky notes with text.</p>
      <form className="discussion-composer" onSubmit={event => { event.preventDefault(); void submit('diagram') }}>
        <label>Diagram description <textarea rows={3} maxLength={900} required value={prompt}
          onChange={event => setPrompt(event.target.value)} placeholder="Describe a system or brainstorm you want to draw" /></label>
        <small>Only this description is sent to the model for diagram jobs.</small>
        <button type="submit" className="editor-primary discussion-button" disabled={busy || !prompt.trim()}>Generate diagram</button>
      </form>
    </>}
    {notice && <p role="status">{notice}</p>}
    {data?.jobs.map(job => <section className="discussion-item ai-job" key={job.id}>
      <div>
        <strong>{job.kind === 'diagram' ? 'Text to diagram' : job.selected_ids.length ? `Selection (${job.selected_ids.length})` : 'Board excerpt'}</strong>
        <p role="status">{jobStatus(job)}</p>
        {job.result && 'summary' in job.result && <>
          <p className="ai-summary">{job.result.summary}</p>
          <small>{job.result.included} included · {job.result.omitted} omitted · {job.result.shortened} shortened</small>
          {job.result.source_ids.length > 0 && <div className="discussion-tags">
            {job.result.source_ids.map((id, index) => <button key={id} type="button" className="editor-secondary discussion-button"
              onClick={() => setNotice(onFocus(id) ? '' : 'That source object is no longer on the canvas.')}>Show source {index + 1}</button>)}
          </div>}
        </>}
        {job.result && 'executive_summary' in job.result && <>
          <BriefResult result={job.result} onFocus={focus} />
          {history(job, 'brief', `ai-brief-${job.id}`, 'Insert brief')}
        </>}
        {job.result && 'findings' in job.result && <>
          {!job.result.findings.length && <p>No findings were supported by this excerpt.</p>}
          {job.result.findings.map(item => <p className="ai-summary" key={item.object_id}>
            {item.comment}{' '}<button type="button" className="editor-secondary discussion-button"
              onClick={() => focus(item.object_id)}>Show object</button>
          </p>)}
          {!!job.result.findings.length && <button type="button" className="editor-primary discussion-button"
            disabled={!ready || submitting || job.applied} onClick={() => void edit(job, 'apply')}>
            {job.applied ? 'Comments posted' : 'Post critique comments'}
          </button>}
        </>}
        {job.result && 'themes' in job.result && !('executive_summary' in job.result) && <>
          <ul>
            {job.result.themes.map((theme, i) => <li key={theme.label}>
              <span className="ai-summary">{theme.label} ({theme.note_ids.length})</span>{' '}
              {job.applied && !job.undone_at && <button type="button" className="editor-secondary discussion-button"
                onClick={() => setNotice(onFocus(`ai-frame-${job.id}-${i}`) ? '' : 'This frame is not on the canvas yet or was deleted.')}>
                Show frame
              </button>}
            </li>)}
          </ul>
          {!job.undone_at && <button type="button" className="editor-primary discussion-button"
            disabled={!ready || submitting} onClick={() => void edit(job, job.applied ? 'undo' : 'apply')}>
            {job.applied ? 'Undo clustering' : 'Apply clusters'}
          </button>}
        </>}
        {job.result && 'nodes' in job.result && (() => {
          const { title, nodes, edges } = job.result
          const labels = new Map(nodes.map(node => [node.id, node.label]))
          return <>
            <p className="ai-summary">{title} · {nodes.length} nodes · {edges.length} connections</p>
            <details>
              <summary>Review graph</summary>
              <ul>{nodes.map(node => <li key={node.id}>{node.label}</li>)}</ul>
              {!!edges.length && <ul>{edges.map(edge => <li key={`${edge.from}/${edge.to}`}>
                {labels.get(edge.from)} → {labels.get(edge.to)}{edge.label ? `: ${edge.label}` : ''}
              </li>)}</ul>}
            </details>
            {history(job, 'diagram', `ai-diagram-${job.id}`, 'Apply diagram')}
          </>
        })()}
        {job.status === 'failed' && <p>{job.error_code && Object.hasOwn(failures, job.error_code)
          ? failures[job.error_code] : 'The job could not be completed. Try again.'}</p>}
      </div>
    </section>)}
  </>
}

function BriefResult({ result, onFocus }: { result: Brief; onFocus: (id: string) => void }) {
  return <div className="ai-brief" aria-label="Cited meeting brief">
    <small>AI draft · {result.included} included · {result.omitted} omitted · {result.shortened} shortened</small>
    {(result.omitted > 0 || result.shortened > 0) && <p>This brief covers an excerpt, not all board content.</p>}
    {briefSections.map(([key, title]) => <section className="ai-brief-section" key={key}>
      <h3>{title}</h3>
      {!result[key].length ? <p>None recorded in the reviewed content.</p> : <ul>{result[key].map((row, i) => <li key={i}>
        <p className="ai-summary">{row.text}</p>
        {(row.owner || row.deadline) && <p className="ai-brief-meta">
          {[row.owner && `Owner: ${row.owner}`, row.deadline && `Deadline: ${row.deadline}`].filter(Boolean).join(' · ')}
        </p>}
        <details>
          <summary>{row.evidence.length} {row.evidence.length === 1 ? 'source' : 'sources'}</summary>
          {row.evidence.map((cite, index) => <blockquote key={`${cite.object_id}-${index}`}>
            <p className="ai-summary">{cite.quote}</p>
            <button type="button" className="editor-secondary discussion-button" onClick={() => onFocus(cite.object_id)}>Show source {index + 1}</button>
          </blockquote>)}
        </details>
      </li>)}</ul>}
    </section>)}
  </div>
}
