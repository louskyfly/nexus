import type { CSSProperties, ReactNode } from 'react';

const PATHS: Record<string, ReactNode> = {
  home: <path d="M3 10.7 12 3l9 7.7V20a1 1 0 0 1-1 1h-5.2v-6.6H9.2V21H4a1 1 0 0 1-1-1z" />,
  folder: <path d="M3 7.2a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8.6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m16.6 16.6 3.9 3.9" />
    </>
  ),
  settings: (
    <>
      <path d="M4 7h9" />
      <path d="M17 7h3" />
      <circle cx="15" cy="7" r="2.2" />
      <path d="M4 17h3" />
      <path d="M11 17h9" />
      <circle cx="9" cy="17" r="2.2" />
    </>
  ),
  star: <path d="m12 3.6 2.6 5.3 5.8.9-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.8l5.8-.9z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="8.4" />
      <path d="M12 7.6V12l2.9 1.8" />
    </>
  ),
  upload: (
    <>
      <path d="M12 16V4" />
      <path d="m7.5 8.5 4.5-4.5 4.5 4.5" />
      <path d="M4 16v2.6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V16" />
    </>
  ),
  plus: <path d="M12 5v14M5 12h14" />,
  grid: (
    <>
      <rect x="3.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="3.5" width="7" height="7" rx="1.6" />
      <rect x="3.5" y="13.5" width="7" height="7" rx="1.6" />
      <rect x="13.5" y="13.5" width="7" height="7" rx="1.6" />
    </>
  ),
  list: <path d="M4 6h16M4 12h16M4 18h16" />,
  chevronRight: <path d="m9 5 7 7-7 7" />,
  chevronLeft: <path d="m15 5-7 7 7 7" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  more: (
    <>
      <circle cx="5" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.4" fill="currentColor" stroke="none" />
    </>
  ),
  download: (
    <>
      <path d="M12 4v12" />
      <path d="m7.5 11.5 4.5 4.5 4.5-4.5" />
      <path d="M4 19h16" />
    </>
  ),
  pencil: (
    <>
      <path d="M4 20h4l10.5-10.5a2.1 2.1 0 0 0-3-3L5 17z" />
      <path d="M13.5 5.5 18.5 10.5" />
    </>
  ),
  move: (
    <>
      <path d="M3 7.2a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8.6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
      <path d="M9 13.4h6" />
      <path d="m12.6 11 2.4 2.4-2.4 2.4" />
    </>
  ),
  trash: (
    <>
      <path d="M4 7h16" />
      <path d="M9.5 7V4.8h5V7" />
      <path d="M6.5 7l.9 12a1.6 1.6 0 0 0 1.6 1.5h6a1.6 1.6 0 0 0 1.6-1.5l.9-12" />
      <path d="M10.5 11v5.5M13.5 11v5.5" />
    </>
  ),
  info: (
    <>
      <circle cx="12" cy="12" r="8.6" />
      <path d="M12 11v5.4" />
      <circle cx="12" cy="7.9" r="0.9" fill="currentColor" stroke="none" />
    </>
  ),
  lock: (
    <>
      <rect x="4.6" y="10.2" width="14.8" height="10" rx="2.4" />
      <path d="M8.4 10.2V7.6a3.6 3.6 0 0 1 7.2 0v2.6" />
    </>
  ),
  sparkles: (
    <>
      <path d="m12 3 1.5 4.1L17.6 8.6l-4.1 1.5L12 14.2l-1.5-4.1L6.4 8.6l4.1-1.5z" />
      <path d="m18.5 14 .8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" />
      <path d="m5.5 15 .6 1.6 1.6.6-1.6.6L5.5 20l-.6-1.6-1.6-.6 1.6-.6z" />
    </>
  ),
  drive: (
    <>
      <rect x="3.4" y="4.4" width="17.2" height="15.2" rx="2.4" />
      <path d="M3.4 14.4h17.2" />
      <circle cx="7" cy="17" r="1" fill="currentColor" stroke="none" />
    </>
  ),
  logout: (
    <>
      <path d="M14 4.5h3.5A1.5 1.5 0 0 1 19 6v12a1.5 1.5 0 0 1-1.5 1.5H14" />
      <path d="M10 16.5 14.5 12 10 7.5" />
      <path d="M4 12h10" />
    </>
  ),
  check: <path d="m5 12.5 4.4 4.4L19 6.7" />,
  file: (
    <>
      <path d="M7 3.5h6.5L18.5 8v12.5H7z" />
      <path d="M13.5 3.5V8h5" />
    </>
  ),
  image: (
    <>
      <rect x="3.5" y="4.5" width="17" height="15" rx="2.2" />
      <circle cx="9" cy="9.6" r="1.6" />
      <path d="m4.5 17 4.6-4.4 3.4 3.2 2.6-2.4 4.4 4" />
    </>
  ),
  music: (
    <>
      <path d="M9 18V6.2l9-1.7v11.2" />
      <circle cx="6.8" cy="18" r="2.2" />
      <circle cx="15.8" cy="15.7" r="2.2" />
    </>
  ),
  video: (
    <>
      <rect x="3.4" y="5.4" width="13" height="13.2" rx="2.2" />
      <path d="m16.4 10 4.2-2.4v8.8L16.4 14z" />
    </>
  ),
  archive: (
    <>
      <rect x="3.6" y="4.2" width="16.8" height="15.6" rx="2.2" />
      <path d="M3.6 9h16.8" />
      <path d="M10 12.4h4" />
    </>
  ),
  sheet: (
    <>
      <rect x="3.6" y="4.4" width="16.8" height="15.2" rx="2.2" />
      <path d="M3.6 9.4h16.8M3.6 14.4h16.8M9.5 4.4v15.2M14.5 4.4v15.2" />
    </>
  ),
  slide: (
    <>
      <rect x="3.4" y="4.4" width="17.2" height="12" rx="2.2" />
      <path d="M12 16.4V21M8.5 21h7" />
      <path d="M7.5 12.6 10.6 9l2.5 2.2 3.4-3.6" />
    </>
  ),
  pdf: (
    <>
      <path d="M6.6 3.5h7L18.4 8v12.5H6.6z" />
      <path d="M13.4 3.5V8h5" />
      <path d="M9.4 12.4h6M9.4 15.6h4.2" />
    </>
  ),
  text: (
    <>
      <path d="M6.6 3.5h7L18.4 8v12.5H6.6z" />
      <path d="M13.4 3.5V8h5" />
      <path d="M9.4 12h6M9.4 15.2h6M9.4 18.2h3.4" />
    </>
  ),
  user: (
    <>
      <circle cx="12" cy="8.4" r="3.4" />
      <path d="M5 20.2a7 7 0 0 1 14 0" />
    </>
  ),
  back: <path d="M15 5 8 12l7 7" />,
  arrowUpRight: (
    <>
      <path d="M7 17 17 7" />
      <path d="M9 7h8v8" />
    </>
  ),
};

export function Icon({
  name,
  size = 18,
  strokeWidth = 1.6,
  style,
  className,
}: {
  name: keyof typeof PATHS | string;
  size?: number;
  strokeWidth?: number;
  style?: CSSProperties;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={style}
      className={className}
      aria-hidden="true"
    >
      {PATHS[name] ?? PATHS.file}
    </svg>
  );
}

export const KIND_ICON: Record<string, string> = {
  folder: 'folder',
  image: 'image',
  pdf: 'pdf',
  doc: 'file',
  sheet: 'sheet',
  slide: 'slide',
  video: 'video',
  audio: 'music',
  archive: 'archive',
  text: 'text',
  other: 'file',
};
