import { useEffect, useRef, useState } from 'react'
import { api } from './api'

export function VoiceSticky({ boardId, ready, onInsert }: { boardId: string; ready: boolean; onInsert: (text: string) => void }) {
  const url = `/boards/${boardId}/voice`
  const [enabled, setEnabled] = useState(false)
  const [state, setState] = useState<'idle' | 'starting' | 'recording' | 'processing'>('idle')
  const [error, setError] = useState('')
  const [draft, setDraft] = useState('')
  const current = useRef<{ controller: AbortController; stream?: MediaStream; recorder?: MediaRecorder; timer?: ReturnType<typeof setTimeout> }>(null)
  useEffect(() => {
    const controller = new AbortController()
    void api<{ enabled: boolean }>(url, 'GET', undefined, controller.signal)
      .then(result => setEnabled(result.enabled)).catch(() => {})
    return () => {
      controller.abort()
      current.current?.controller.abort()
      current.current?.stream?.getTracks().forEach(track => track.stop())
      clearTimeout(current.current?.timer)
    }
  }, [url])
  async function record() {
    if (current.current || !ready) return
    const capture = { controller: new AbortController(), stream: undefined as MediaStream | undefined,
      recorder: undefined as MediaRecorder | undefined, timer: undefined as ReturnType<typeof setTimeout> | undefined }
    current.current = capture
    const { signal } = capture.controller
    setState('starting')
    setError('')
    try {
      const mime = ['audio/webm', 'audio/ogg', 'audio/mp4'].find(value => MediaRecorder.isTypeSupported(value))
      if (!mime || !navigator.mediaDevices) throw new Error('Microphone recording is not supported here.')
      capture.stream = await navigator.mediaDevices.getUserMedia({ audio: true })
      if (signal.aborted) { capture.stream.getTracks().forEach(track => track.stop()); return }
      const recorder = new MediaRecorder(capture.stream, { mimeType: mime, audioBitsPerSecond: 32_000 })
      capture.recorder = recorder
      const chunks: Blob[] = []
      recorder.ondataavailable = event => { if (event.data.size) chunks.push(event.data) }
      recorder.start()
      capture.timer = setTimeout(() => { if (recorder.state === 'recording') recorder.stop() }, 30_000)
      setState('recording')
      await new Promise<void>((resolve, reject) => {
        recorder.onstop = () => resolve()
        recorder.onerror = () => reject(new Error('Recording failed.'))
      })
      capture.stream.getTracks().forEach(track => track.stop())
      if (signal.aborted) return
      setState('processing')
      const response = await fetch(`/api${url}`, { method: 'POST', credentials: 'same-origin', signal,
        headers: { 'Content-Type': mime }, body: new Blob(chunks, { type: mime }) })
      if (!response.ok) throw new Error('Transcription could not finish. Try again.')
      const { text } = await response.json() as { text: string }
      if (!text) throw new Error('No speech was detected.')
      setDraft(text)
    } catch (reason) { if (!signal.aborted) setError((reason as Error).message) }
    finally {
      capture.stream?.getTracks().forEach(track => track.stop())
      clearTimeout(capture.timer)
      current.current = null
      if (!signal.aborted) setState('idle')
    }
  }
  if (!enabled) return null
  return <section className="discussion-composer" aria-label="Voice to sticky">
    <h2 className="discussion-tool-heading">Voice to sticky</h2>
    <small>Record up to 30 seconds. Your audio goes to this deployment’s Whisper service.</small>
    <button type="button" className="editor-secondary discussion-button" disabled={state !== 'recording' && (!ready || state !== 'idle')}
      onClick={() => state === 'recording' ? current.current?.recorder?.stop() : void record()}>
      {state === 'recording' ? 'Stop recording' : state === 'starting' ? 'Waiting for microphone…'
        : state === 'processing' ? 'Transcribing…' : 'Record sticky note'}
    </button>
    {error && <p role="alert">{error}</p>}
    {!!draft && <label>Transcript <textarea value={draft} maxLength={2000} onChange={event => setDraft(event.target.value)} /></label>}
    {!!draft && <button type="button" className="editor-primary discussion-button" disabled={!ready || !draft.trim()}
      onClick={() => { onInsert(draft.trim()); setDraft('') }}>Insert voice sticky</button>}
  </section>
}
