import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useBlocker } from 'react-router-dom'
import type { BoardState } from '../board/model'
import { saveWorkspaceBoard, type BoardDocument } from './workspaceStorage'

export function useBoardSave(document: BoardDocument, board: BoardState) {
  const { id } = document
  const revision = useRef(document.revision)
  const persisted = useRef(document.board)
  const latest = useRef(board)
  const pending = useRef<Promise<boolean> | null>(null)
  const [saved, setSaved] = useState(document.board)
  const [error, setError] = useState<string | null>(null)
  const [writing, setWriting] = useState(false)
  const dirty = board !== saved || writing
  useLayoutEffect(() => { latest.current = board }, [board])

  const flush = useCallback((): Promise<boolean> => {
    if (pending.current) return pending.current
    if (latest.current === persisted.current) return Promise.resolve(true)
    setWriting(true)
    setError(null)
    const task = (async () => {
      try {
        while (latest.current !== persisted.current) {
          const snapshot = latest.current
          revision.current = await saveWorkspaceBoard(id, revision.current, snapshot)
          persisted.current = snapshot
          setSaved(snapshot)
        }
        return true
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : 'Changes were not saved on this device.')
        return false
      } finally {
        pending.current = null
        setWriting(false)
      }
    })()
    pending.current = task
    return task
  }, [id])

  useEffect(() => {
    if (board === persisted.current) return
    const timer = window.setTimeout(() => { void flush() }, 250)
    return () => window.clearTimeout(timer)
  }, [board, flush])

  const blocker = useBlocker(({ currentLocation, nextLocation }) =>
    dirty && currentLocation.pathname !== nextLocation.pathname)
  useEffect(() => {
    if (blocker.state !== 'blocked') return
    if (dirty) void flush()
    else blocker.proceed()
  }, [blocker, dirty, flush])

  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  return { flush, error, blocker, status: error ? 'error' : dirty ? 'saving' : 'saved' }
}
