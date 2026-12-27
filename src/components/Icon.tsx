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
  | 'chevron'
  | 'more'
  | 'fill'
  | 'stroke'
  | 'align-left'
  | 'align-center'
  | 'align-right'
  | 'device'
  | 'close'
  | 'example'
  | 'back'
  | 'grid'
  | 'list'
  | 'search'
  | 'clock'
  | 'edit'
  | 'text-smaller'
  | 'text-larger'
  | 'comment'
  | 'sparkle'
  | 'share'
  | 'bell'
  | 'panel'
  | 'template'
  | 'map'
  | 'export'
  | 'align-obj-left'
  | 'align-obj-center'
  | 'align-obj-right'
  | 'align-obj-top'
  | 'align-obj-middle'
  | 'align-obj-bottom'
  | 'distribute-h'
  | 'distribute-v'
  | 'tidy'
  | 'size'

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
      return <svg {...shared}><path d="m5 3 14 10-7 1-3 6L5 3Z" /></svg>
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
      return <svg {...shared}><path d="M4 9V5h5m6 0h5v4m0 6v4h-5m-6 0H4v-4M8 9h8" /></svg>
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
      return <svg {...shared}><path d="m3 9 9-5 9 5-9 5-9-5Zm1 5 8 4 8-4m-16 4 8 4 8-4" /></svg>
    case 'backward':
      return <svg {...shared}><path d="m4 6 8-4 8 4M4 10l8-4 8 4M3 15l9-5 9 5-9 5-9-5Z" /></svg>
    case 'fit':
      return <svg {...shared}><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /><path d="m4 4 6 6m10-6-6 6M4 20l6-6m10 6-6-6" /></svg>
    case 'fitSelection':
      return <svg {...shared}><rect x="5" y="5" width="14" height="14" rx="2" /><path d="M9 9h6v6H9zM3 9V5a2 2 0 0 1 2-2h4M21 9V5a2 2 0 0 0-2-2h-4M3 15v4a2 2 0 0 0 2 2h4M21 15v4a2 2 0 0 1-2 2h-4" /></svg>
    case 'help':
      return <svg {...shared}><circle cx="12" cy="12" r="9" /><path d="M9.6 9a2.5 2.5 0 1 1 4.6 1.3c-.8 1.1-2.2 1.4-2.2 3" /><path d="M12 17.2h.01" /></svg>
    case 'chevron':
      return <svg {...shared}><path d="m6 9 6 6 6-6" /></svg>
    case 'more':
      return <svg {...shared} fill="currentColor" stroke="none"><circle cx="5" cy="12" r="1.65" /><circle cx="12" cy="12" r="1.65" /><circle cx="19" cy="12" r="1.65" /></svg>
    case 'fill':
      return <svg {...shared}><path d="m3 12 7-7 8 8-6 6a2 2 0 0 1-3 0l-6-6v-1Zm0 1h15M7 3l4 4m9 8c-3 3-2 5 0 5s3-2 0-5Z" /></svg>
    case 'stroke':
      return <svg {...shared}><path d="m4 16 12-12 4 4L8 20H4v-4Zm10-10 4 4" /></svg>
    case 'align-left':
      return <svg {...shared}><path d="M4 6h16M4 10h10M4 14h16M4 18h10" /></svg>
    case 'align-center':
      return <svg {...shared}><path d="M4 6h16M7 10h10M4 14h16M7 18h10" /></svg>
    case 'align-right':
      return <svg {...shared}><path d="M4 6h16M10 10h10M4 14h16M10 18h10" /></svg>
    case 'device':
      return <svg {...shared}><rect x="3" y="4.5" width="18" height="13" rx="2" /><path d="M8 21h8m-4-3.5V21" /></svg>
    case 'close':
      return <svg {...shared}><path d="m6 6 12 12M18 6 6 18" /></svg>
    case 'example':
      return <svg {...shared}><rect x="3" y="4.5" width="18" height="15" rx="2" /><path d="M11 4.5v15m3-10h4m-4 4h4" /></svg>
    case 'back':
      return <svg {...shared}><path d="m11 5-7 7 7 7M4 12h16" /></svg>
    case 'grid':
      return <svg {...shared}><path d="M4 4h6v6H4zm10 0h6v6h-6zM4 14h6v6H4zm10 0h6v6h-6z" /></svg>
    case 'list':
      return <svg {...shared}><path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" /></svg>
    case 'search':
      return <svg {...shared}><circle cx="10.5" cy="10.5" r="5.5" /><path d="m15 15 4 4" /></svg>
    case 'clock':
      return <svg {...shared}><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></svg>
    case 'edit':
      return <svg {...shared}><path d="m4 16 12-12 4 4L8 20H4v-4Zm10-10 4 4" /></svg>
    case 'text-smaller':
      return <svg {...shared}><path d="m3 19 5-13 5 13M4.8 14.5h6.4M15 12h6" /></svg>
    case 'text-larger':
      return <svg {...shared}><path d="m3 19 5-13 5 13M4.8 14.5h6.4M15 12h6M18 9v6" /></svg>
    case 'comment':
      return <svg {...shared}><path d="M4 5.5A1.5 1.5 0 0 1 5.5 4h13A1.5 1.5 0 0 1 20 5.5v9a1.5 1.5 0 0 1-1.5 1.5H10l-4.5 4v-4h0A1.5 1.5 0 0 1 4 14.5v-9Z" /><path d="M8 9h8M8 12h5" /></svg>
    case 'sparkle':
      return <svg {...shared}><path d="M11 3.5 12.8 9l5.7 1.8-5.7 1.8L11 18.2l-1.8-5.6-5.7-1.8L9.2 9 11 3.5Z" /><path d="M18.5 3v4M16.5 5h4M18 16v4M16 18h4" /></svg>
    case 'share':
      return <svg {...shared}><circle cx="9" cy="8" r="3.2" /><path d="M3.5 19.5a5.5 5.5 0 0 1 11 0M17.5 8v6M14.5 11h6" /></svg>
    case 'bell':
      return <svg {...shared}><path d="M6 16V11a6 6 0 1 1 12 0v5l1.5 2h-15L6 16Z" /><path d="M10 20.5a2.2 2.2 0 0 0 4 0" /></svg>
    case 'panel':
      return <svg {...shared}><rect x="3.5" y="4.5" width="17" height="15" rx="2" /><path d="M14.5 4.5v15" /></svg>
    case 'template':
      return <svg {...shared}><rect x="3.5" y="3.5" width="17" height="17" rx="2" /><path d="M3.5 9h17M9.5 9v11.5" /></svg>
    case 'map':
      return <svg {...shared}><path d="m3.5 6.5 5.5-2.5 6 2.5 5.5-2.5v13.5L15 20l-6-2.5-5.5 2.5V6.5Z" /><path d="M9 4v13.5M15 6.5V20" /></svg>
    case 'export':
      return <svg {...shared}><path d="M12 15V4M7.5 8.5 12 4l4.5 4.5" /><path d="M5 13v5.5A1.5 1.5 0 0 0 6.5 20h11a1.5 1.5 0 0 0 1.5-1.5V13" /></svg>
    case 'align-obj-left':
      return <svg {...shared}><path d="M5 4v16" /><rect x="8" y="6" width="11" height="4" rx="1" /><rect x="8" y="14" width="7" height="4" rx="1" /></svg>
    case 'align-obj-center':
      return <svg {...shared}><path d="M12 4v16" /><rect x="6" y="6" width="12" height="4" rx="1" /><rect x="8" y="14" width="8" height="4" rx="1" /></svg>
    case 'align-obj-right':
      return <svg {...shared}><path d="M19 4v16" /><rect x="5" y="6" width="11" height="4" rx="1" /><rect x="9" y="14" width="7" height="4" rx="1" /></svg>
    case 'align-obj-top':
      return <svg {...shared}><path d="M4 5h16" /><rect x="6" y="8" width="4" height="11" rx="1" /><rect x="14" y="8" width="4" height="7" rx="1" /></svg>
    case 'align-obj-middle':
      return <svg {...shared}><path d="M4 12h16" /><rect x="6" y="6" width="4" height="12" rx="1" /><rect x="14" y="8" width="4" height="8" rx="1" /></svg>
    case 'align-obj-bottom':
      return <svg {...shared}><path d="M4 19h16" /><rect x="6" y="5" width="4" height="11" rx="1" /><rect x="14" y="9" width="4" height="7" rx="1" /></svg>
    case 'distribute-h':
      return <svg {...shared}><path d="M4 4v16M20 4v16" /><rect x="9.5" y="7" width="5" height="10" rx="1" /></svg>
    case 'distribute-v':
      return <svg {...shared}><path d="M4 4h16M4 20h16" /><rect x="7" y="9.5" width="10" height="5" rx="1" /></svg>
    case 'tidy':
      return <svg {...shared}><rect x="4.5" y="4.5" width="6" height="6" rx="1" /><rect x="13.5" y="4.5" width="6" height="6" rx="1" /><rect x="4.5" y="13.5" width="6" height="6" rx="1" /><rect x="13.5" y="13.5" width="6" height="6" rx="1" /></svg>
    case 'size':
      return <svg {...shared}><path d="M4 9V4h5M20 15v5h-5M4 4l6 6M20 20l-6-6" /></svg>
  }
}
