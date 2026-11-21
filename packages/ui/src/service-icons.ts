/**
 * CADLETE Mfg line icons: one per service line plus a few for the site.
 * 24 x 24 grid, drawn as strokes (fill none, round caps and joins, stroke
 * width about 1.6). Original drawings; plain path data so Astro pages (server
 * side) and React islands render exactly the same icon.
 */
export const SERVICE_ICON_PATHS: Record<string, string> = {
  // End mill in its collet, cutting a pocket into a block.
  'cnc-machining': 'M9 2.5h6V6H9zM10.5 6v6.5L12 14l1.5-1.5V6M10.5 8.4l3 1.2M10.5 10.6l3 1.2M3 15h18v6H3zM8.5 15v2.4h7V15',
  // Print head on its rail above a part built in layers.
  '3d-printing': 'M3 3.5h18M9 3.5V7.5h6V3.5M11 7.5h2L12 9.5zM5 21h14M6.5 18h11M8 15h8M9.5 12h5',
  // A bent sheet: two parallel lines show the thickness through the bends.
  'sheet-metal-fabrication': 'M3 17.5h7.5L14.5 5H21M3 20.5h9.4l4-12.5H21M3 17.5v3M21 5v3',
  // Laser head, beam and sparks over a sheet.
  'laser-cutting': 'M9 2.5h6v5L12 10 9 7.5zM12 10v5M2.5 17.5 12 14l9.5 3.5L12 21zM8.6 13l-1.8-1.2M15.4 13l1.8-1.2',
  // Two mould halves, the part between them, the sprue from above.
  'injection-molding': 'M3 4h5v16H3zM16 4h5v16h-5zM10 9h4v6h-4zM12 2v7M8 7h2M14 7h2M8 17h2M14 17h2',
  // A silicone mould block with its parting line and pouring funnel.
  'vacuum-casting': 'M4 10h16v10H4zM4 15h16M9.5 10V7h5v3M9 3h6l-1.5 4h-3zM8 18h.01M16 18h.01',
  // A ladle pouring metal into a die.
  'die-casting': 'M8.5 13h12.5v8H8.5zM11.5 17h7M2.5 6h6.5l-1.2 4.5H3.7zM9 7.5 12.5 4M7.8 10.5c1 .8 1.6 1.6 1.7 2.5',
  // A folded box with its flaps.
  packaging: 'M3 7.5 12 3l9 4.5v9L12 21l-9-4.5zM3 7.5l9 4.5 9-4.5M12 12v9M7.5 5.2l9 4.6',
  // A bare board with traces and a pad.
  'pcb-fabrication': 'M3 4h18v16H3zM6.5 8H10l3 3h4.5M6.5 13.5H9l2 2h6.5M15.5 6.5h3v3h-3zM6.5 17h.01',
  // A chip with its pins, placed on a board.
  'pcb-assembly': 'M7.5 7.5h9v9h-9zM10.5 4.5v3M13.5 4.5v3M10.5 16.5v3M13.5 16.5v3M4.5 10.5h3M4.5 13.5h3M16.5 10.5h3M16.5 13.5h3M10 10h.01',
  // A finished product: enclosure with a screen and a knob.
  'box-build': 'M3 6h18v12.5H3zM6 9h8v6.5H6zM17.5 10.2v.1M16.5 13.5h2M5 18.5 4 21M19 18.5l1 2.5',
  // Pencil and ruler: design and engineering.
  design: 'M3.5 20.5 4.5 16 16 4.5 19.5 8 8 19.5zM13.5 7l3.5 3.5M14 20.5h7M16.5 18v2.5M19 18v2.5',
  'product-development': 'M3.5 20.5 4.5 16 16 4.5 19.5 8 8 19.5zM13.5 7l3.5 3.5M14 20.5h7M16.5 18v2.5M19 18v2.5',
  'mechanical-design': 'M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  'pcb-design': 'M8 4h8a4 4 0 0 1 4 4v8a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4zM9 9h6v6H9z',
  'firmware-software': 'M4 5h16v14H4zM8 10l-2 2 2 2M16 10l2 2-2 2M13 9l-2 6',
  'custom-project': 'M12 3v18M3 12h18',
};

/** General icons used on the public pages. Same grid and stroke. */
export const SITE_ICON_PATHS = {
  upload: 'M12 16V4m0 0-4 4m4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3',
  shield: 'M12 3 4 6v6c0 4.5 3.2 8 8 9 4.8-1 8-4.5 8-9V6zM9 12l2 2 4-4',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 15v2',
  clock: 'M12 7v5l3 2M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
  truck: 'M3 6h11v10H3zM14 9h4l3 3v4h-7M7.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3zM17.5 19a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3z',
  check: 'm5 12.5 4.5 4.5L19 7.5',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  external: 'M14 4h6v6M20 4l-9 9M18 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1h5',
  cube: 'M12 3 4 7.5v9L12 21l8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9',
  layers: 'm12 3 9 5-9 5-9-5zM3 13l9 5 9-5M3 17.5l9 5 9-5',
  eye: 'M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12zM12 14.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  ruler: 'M3 17 17 3l4 4L7 21zM7 13l2 2M10 10l2 2M13 7l2 2',
  search: 'M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20 20l-4-4',
  chat: 'M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1h-8l-5 4v-4H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1zM8 10h8M8 13h5',
  doc: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  globe: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM3 12h18M12 3c2.5 2.5 3.8 5.5 3.8 9s-1.3 6.5-3.8 9c-2.5-2.5-3.8-5.5-3.8-9S9.5 5.5 12 3z',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM4.5 20a7.5 7.5 0 0 1 15 0',
  menu: 'M4 7h16M4 12h16M4 17h16',
  close: 'M6 6l12 12M18 6 6 18',
  chevron: 'm6 9 6 6 6-6',
  factory: 'M3 21V10l6 3.5V10l6 3.5V5h4a2 2 0 0 1 2 2v14zM7 17h2M12 17h2M17 17h2',
  mail: 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM3.5 7.5 12 13l8.5-5.5',
  phone: 'M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1z',
  pin: 'M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21zM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  receipt: 'M6 3h12v18l-3-2-3 2-3-2-3 2zM9 8h6M9 12h6M9 16h3',
  repeat: 'M4 12a8 8 0 0 1 13.7-5.7L20 8.5M20 4v4.5h-4.5M20 12a8 8 0 0 1-13.7 5.7L4 15.5M4 20v-4.5h4.5',
  camera: 'M4 7h4l2-2.5h4L16 7h4v12H4zM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z',
  star: 'm12 3 2.7 5.6 6.1.8-4.4 4.3 1 6.1L12 17l-5.4 2.8 1-6.1-4.4-4.3 6.1-.8z',
} as const;

export type SiteIconName = keyof typeof SITE_ICON_PATHS;
