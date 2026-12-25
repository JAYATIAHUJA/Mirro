import { useEffect, useRef, useState } from 'react'
import { api, ApiError } from './api'

type Job = {
  id: string
  status: 'queued' | 'running' | 'completed' | 'failed'
  attempt: number
  selected_ids: string[]
  result: { summary: string; source_ids: string[]; included: number; omitted: number; shortened: number } | null
  error_code: string | null
}
type Jobs = { enabled: boolean; jobs: Job[] }
type Submission = { request_id: string; selected_ids: string[] }
const active = (job: Job) => job.status === 'queued' || job.status === 'running'
const failures: Record<string, string> = {
  provider_unavailable: 'The model server could not finish this request. Check that it is running, then try again.',
  provider_configuration: 'The model is unavailable or misconfigured. Ask your administrator to check the model server.',
  invalid_output: 'The model did not return a valid summary. Try again with a smaller selection.',
  timed_out: 'The model took too long. Try a smaller selection or ask your administrator about a faster model.',
  queue_expired: 'The request waited too long in the queue. Try again.',
  worker_interrupted: 'Processing was interrupted too many times. Try again.',
  access_changed: 'Your board permissions changed before processing finished.',
}
const submissionErrors: Record<string, string> = {
  ai_disabled: 'The AI facilitator is not configured on this server.',
  request_changed: 'The selection changed. Submit again with the current selection.',
  job_active: 'You already have an active AI job. Wait for it to finish before starting another.',
  job_limit: 'You have reached the hourly AI job limit. Try again later.',
  selection_changed: 'Some selected objects are not on the saved board. Wait for sync and select them again.',
  empty_context: 'There is no saved text in this scope to summarize.',
}

function jobStatus(job: Job) {
  switch (job.status) {
    case 'queued': return job.attempt ? 'Waiting to retry' : 'Queued'
    case 'running': return `Generating summary (attempt ${job.attempt} of 3)`
    case 'completed': return 'Summary ready'
    case 'failed': return 'Summary failed'
  }
}

export function AiFacilitator({ boardId, selection, ready, onFocus }: {
  boardId: string; selection: string[]; ready: boolean; onFocus: (id: string) => boolean
}) {
  const path = `/boards/${boardId}/ai-jobs`
  const [data, setData] = useState<Jobs>()
  const [requestError, setRequestError] = useState('')
  const [pollError, setPollError] = useState('')
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [revision, refresh] = useState(0)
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

  async function submit() {
    if (inFlight.current) return
    const ids = [...selection].sort()
    const body = lastRequest.current && JSON.stringify(lastRequest.current.selected_ids) === JSON.stringify(ids)
      ? lastRequest.current : { request_id: crypto.randomUUID(), selected_ids: ids }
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
      setData(old => ({ enabled: true, jobs: [job, ...(old?.jobs ?? []).filter(other => other.id !== job.id)] }))
      refresh(value => value + 1)
    } catch (error) {
      if (!controller.signal.aborted) setRequestError(error instanceof TypeError
        ? 'The server could not be reached. Try again to check whether it received the request.' : (error as Error).message)
    } finally {
      if (inFlight.current === controller) inFlight.current = undefined
      if (!controller.signal.aborted) setSubmitting(false)
    }
  }

  return <>
    <h2>AI facilitator</h2>
    <p>Summarize the saved board or the objects you select. The result is private to you and does not edit the canvas.</p>
    <p className="discussion-context">Context: {selection.length ? `${selection.length} selected ${selection.length === 1 ? 'object' : 'objects'}` : 'Board excerpt'}. Saved object text is sent to the configured model.</p>
    {selection.length > 16 && <p>Select up to 16 objects.</p>}
    {!ready && <p>Wait for the canvas to catch up before submitting.</p>}
    {!data && !pollError && <p role="status">Loading AI jobs…</p>}
    {data && !data.enabled && <p>The AI facilitator is not configured on this server.</p>}
    {pollError && <p role="alert">{pollError} <button type="button" onClick={() => refresh(value => value + 1)}>Refresh jobs</button></p>}
    {requestError && <p role="alert">{requestError}</p>}
    {data?.enabled && <button type="button" className="editor-primary discussion-button"
      disabled={!ready || selection.length > 16 || submitting || data.jobs.some(active)} onClick={() => void submit()}>
      {submitting ? 'Submitting…' : selection.length ? 'Summarize selection' : 'Summarize board'}
    </button>}
    {notice && <p role="status">{notice}</p>}
    {data?.jobs.map(job => <section className="discussion-item ai-job" key={job.id}>
      <div>
        <strong>{job.selected_ids.length ? `Selection (${job.selected_ids.length})` : 'Board excerpt'}</strong>
        <p role="status">{jobStatus(job)}</p>
        {job.result && <>
          <p className="ai-summary">{job.result.summary}</p>
          <small>{job.result.included} included · {job.result.omitted} omitted · {job.result.shortened} shortened</small>
          {job.result.source_ids.length > 0 && <div className="discussion-tags">
            {job.result.source_ids.map((id, index) => <button key={id} type="button" className="editor-secondary discussion-button"
              onClick={() => setNotice(onFocus(id) ? '' : 'That source object is no longer on the canvas.')}>Show source {index + 1}</button>)}
          </div>}
        </>}
        {job.status === 'failed' && <p>{job.error_code && Object.hasOwn(failures, job.error_code)
          ? failures[job.error_code] : 'The summary could not be completed. Try again.'}</p>}
      </div>
    </section>)}
  </>
}
