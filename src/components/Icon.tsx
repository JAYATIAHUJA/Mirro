export type IconName =
  | 'select'
  | 'hand'
  | 'sticky'
  | 'rectangle'
  | 'ellipse'
  | 'text'
  | 'connector'
  | 'arrow'
  | 'frame'
  | 'minus'
  | 'plus'
  | 'reset'
  | 'check'
  | 'warning'
  | 'undo'
  | 'redo'
  | 'copy'
  | 'duplicate'
  | 'delete'
  | 'forward'
  | 'backward'
  | 'fit'
  | 'fitSelection'
  | 'help'

interface IconProps {
  name: IconName
  className?: string
}

export function Icon({ name, className = 'h-5 w-5' }: IconProps) {
  const shared = {
    className,
    fill: 'none',
    stroke: 'currentColor',
    strokeLinecap: 'round' as const,
    strokeLinejoin: 'round' as const,
    strokeWidth: 1.8,
    viewBox: '0 0 24 24',
    'aria-hidden': true as const,
  }

  switch (name) {
    case 'select':
      return <svg {...shared}><path d="m6 3 12 11-6 .5-2.5 5.5L6 3Z" /><path d="m13 14 4 6" /></svg>
    case 'hand':
      return <svg {...shared}><path d="M8 11V5.5a1.5 1.5 0 0 1 3 0V10" /><path d="M11 9V4.5a1.5 1.5 0 0 1 3 0V10" /><path d="M14 9.5V6a1.5 1.5 0 0 1 3 0v7" /><path d="M8 10.5 6.7 9.2a1.7 1.7 0 0 0-2.4 2.4l4.8 6.1A4 4 0 0 0 12.2 19h2.3a4 4 0 0 0 4-4v-2" /></svg>
    case 'sticky':
      return <svg {...shared}><path d="M5 4.5h14v11l-4.5 4H5v-15Z" /><path d="M14.5 19.5v-4h4" /><path d="M8 9h8M8 12h6" /></svg>
    case 'rectangle':
      return <svg {...shared}><rect x="4" y="5" width="16" height="14" rx="2" /></svg>
    case 'ellipse':
      return <svg {...shared}><ellipse cx="12" cy="12" rx="8" ry="6.5" /></svg>
    case 'text':
      return <svg {...shared}><path d="M5 6V4h14v2M12 4v16M9 20h6" /></svg>
    case 'connector':
      return <svg {...shared}><path d="M5 18 19 6" /><circle cx="5" cy="18" r="1.5" /><circle cx="19" cy="6" r="1.5" /></svg>
    case 'arrow':
      return <svg {...shared}><path d="M5 18 19 6M11 6h8v8" /></svg>
    case 'frame':
      return <svg {...shared}><rect x="4" y="5" width="16" height="14" rx="2" /><path d="M4 9h16" /></svg>
    case 'minus':
      return <svg {...shared}><path d="M5 12h14" /></svg>
    case 'plus':
      return <svg {...shared}><path d="M12 5v14M5 12h14" /></svg>
    case 'reset':
      return <svg {...shared}><path d="M4.5 10a7.5 7.5 0 1 1 .8 5.8" /><path d="M4 4.5V10h5.5" /><path d="M12 8v4l2.5 1.5" /></svg>
    case 'check':
      return <svg {...shared}><path d="m5 12 4 4L19 6" /></svg>
    case 'warning':
      return <svg {...shared}><path d="M12 3 2.8 19h18.4L12 3Z" /><path d="M12 9v4M12 16.5h.01" /></svg>
    case 'undo':
      return <svg {...shared}><path d="M9 14 4 9l5-5" /><path d="M4.5 9H14a6 6 0 0 1 0 12h-2" /></svg>
    case 'redo':
      return <svg {...shared}><path d="m15 14 5-5-5-5" /><path d="M19.5 9H10a6 6 0 0 0 0 12h2" /></svg>
    case 'copy':
      return <svg {...shared}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /></svg>
    case 'duplicate':
      return <svg {...shared}><rect x="8" y="8" width="12" height="12" rx="2" /><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3" /><path d="M12 14h4M14 12v4" /></svg>
    case 'delete':
      return <svg {...shared}><path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3" /></svg>
    case 'forward':
      return <svg {...shared}><path d="M4 17h7V7" /><path d="m8 11 3-4 3 4" /><path d="M14 17h6" /></svg>
    case 'backward':
      return <svg {...shared}><path d="M4 17h6V7" /><path d="m7 11 3-4 3 4" /><path d="M14 17h6" /></svg>
    case 'fit':
      return <svg {...shared}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /><path d="m4 4 6 6m10-6-6 6M4 20l6-6m10 6-6-6" /></svg>
    case 'fitSelection':
      return <svg {...shared}><rect x="5" y="5" width="14" height="14" rx="2" /><path d="M9 9h6v6H9zM3 9V5a2 2 0 0 1 2-2h4M21 9V5a2 2 0 0 0-2-2h-4M3 15v4a2 2 0 0 0 2 2h4M21 15v4a2 2 0 0 1-2 2h-4" /></svg>
    case 'help':
      return <svg {...shared}><circle cx="12" cy="12" r="9" /><path d="M9.6 9a2.5 2.5 0 1 1 4.6 1.3c-.8 1.1-2.2 1.4-2.2 3" /><path d="M12 17.2h.01" /></svg>
  }
}
