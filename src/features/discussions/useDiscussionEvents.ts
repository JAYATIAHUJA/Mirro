import { useEffect, useEffectEvent } from 'react'

export function useDiscussionEvents(refresh: (boardId?: string) => void, active = true) {
  const onChange = useEffectEvent(refresh)
  useEffect(() => {
    if (!active) return
    const events = new EventSource('/api/discussion-events')
    events.addEventListener('ready', () => onChange())
    events.addEventListener('change', (event: MessageEvent<string>) => onChange(event.data))
    const fallback = window.setInterval(() => {
      if (events.readyState !== EventSource.OPEN) onChange()
    }, 15_000)
    return () => { events.close(); window.clearInterval(fallback) }
  }, [active])
}
