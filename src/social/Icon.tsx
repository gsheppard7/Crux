const paths = {
  Feed: 'M3 10 12 3l9 7v11h-6v-7H9v7H3z',
  Climb: 'M2 20 10 4l4 8 3-5 6 13H2Zm5-10 3 2 3-2',
  Saved: 'M6 3h12v18l-6-4-6 4z',
  Profile: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',
  Like: 'M12 21 3.6 12A5.5 5.5 0 0 1 12 5a5.5 5.5 0 0 1 8.4 7Z',
  Comment: 'M21 11a9 8 0 0 1-9 8q-2 0-4-1l-5 3 1-6A9 8 0 1 1 21 11Z',
  Share: 'M12 15V2m-5 5 5-5 5 5M6 10H3v11h18V10h-3',
  Add: 'M12 5v14M5 12h14',
  Import: 'M12 3v12m-5-5 5 5 5-5M4 21h16',
  Place: 'M12 22s7-7 7-13a7 7 0 1 0-14 0c0 6 7 13 7 13Zm2.5-13a2.5 2.5 0 1 1-5 0 2.5 2.5 0 0 1 5 0Z',
  close: 'm6 6 12 12M18 6 6 18',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  back: 'm15 4-8 8 8 8',
  next: 'm9 4 8 8-8 8',
  Video: 'M3 6h12v12H3zM15 11l6-4v10l-6-4z',
  play: 'M7 4v16l13-8z',
  pause: 'M8 5v14M16 5v14',
  sound: 'M4 9v6h4l5 4V5L8 9zM16.5 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12',
  muted: 'M4 9v6h4l5 4V5L8 9zM17 9.5l5 5M22 9.5l-5 5',
}

export function Icon({ name, filled = false }: { name: keyof typeof paths; filled?: boolean }) {
  return (
    <svg
      aria-hidden="true"
      width="23"
      height="23"
      viewBox="0 0 24 24"
      stroke="currentColor"
      strokeWidth="1.8"
      fill={filled ? 'currentColor' : 'none'}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
