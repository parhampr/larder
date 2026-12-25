// Larder icon set. 16 px grid, 1.5 px stroke, drawn for this project.
const P = {
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5 14 14"/>',
  plus: '<path d="M8 3v10M3 8h10"/>',
  copy: '<rect x="5.5" y="5.5" width="8" height="8" rx="1.5"/><path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5"/>',
  trash: '<path d="M2.5 4.5h11M6 4.5V3.2c0-.4.3-.7.7-.7h2.6c.4 0 .7.3.7.7v1.3M4 4.5l.6 8c0 .5.5.9 1 .9h4.8c.5 0 1-.4 1-.9l.6-8M6.6 7v4M9.4 7v4"/>',
  pin: '<path d="m9.6 2.4 4 4-2 .9-2.1 2.1.2 2.6-1 1-5.7-5.7 1-1 2.6.2 2.1-2.1zM5.2 10.8 2.5 13.5"/>',
  refresh: '<path d="M13.5 8a5.5 5.5 0 1 1-1.7-4"/><path d="M13.6 2.4v2.9h-2.9"/>',
  download: '<path d="M8 2.5v8M4.5 7.2 8 10.7l3.5-3.5M3 13.5h10"/>',
  // Export and Import are drawn from the app's point of view: the tray is Larder.
  export: '<path d="M8 10.7v-8M4.5 6 8 2.5 11.500 6M3 13.5h10"/>',
  import: '<path d="M8 2.5v8M4.5 7.2 8 10.7l3.5-3.5M3 13.5h10"/>',
  upload: '<path d="M8 10.7v-8M4.5 6 8 2.5 11.500 6M3 13.5h10"/>',
  external: '<path d="M9.2 2.8h4v4M13.200 2.8 7.500 8.500M11.200 9.500v2.300a1 1 0 0 1-1 1H4.200a1 1 0 0 1-1-1V5.800a1 1 0 0 1 1-1h2.300"/>',
  settings: '<path d="M2.500 5h5.500M11.500 5h2M2.500 11h2M8 11h5.500"/><circle cx="9.700" cy="5" r="1.700"/><circle cx="6.300" cy="11" r="1.700"/>',
  chevronDown: '<path d="m4 6 4 4 4-4"/>',
  chevronRight: '<path d="m6 4 4 4-4 4"/>',
  chevronLeft: '<path d="m10 4-4 4 4 4"/>',
  close: '<path d="m4 4 8 8M12 4l-8 8"/>',
  check: '<path d="m3 8.500 3.200 3L13 4.500"/>',
  undo: '<path d="M5.800 3.500 2.500 6.800l3.300 3.300"/><path d="M2.500 6.800h7.200a3.300 3.300 0 0 1 0 6.600H7.500"/>',
  redo: '<path d="m10.200 3.500 3.300 3.300-3.300 3.300"/><path d="M13.500 6.800H6.300a3.300 3.300 0 0 0 0 6.600h2.200"/>',
  more: '<circle cx="3.500" cy="8" r=".9" fill="currentColor"/><circle cx="8" cy="8" r=".9" fill="currentColor"/><circle cx="12.500" cy="8" r=".9" fill="currentColor"/>',
  database: '<ellipse cx="8" cy="4" rx="5" ry="2"/><path d="M3 4v8c0 1.100 2.200 2 5 2s5-.9 5-2V4"/><path d="M3 8c0 1.100 2.200 2 5 2s5-.9 5-2"/>',
  table: '<rect x="2.500" y="3" width="11" height="10" rx="1.500"/><path d="M2.500 6.500h11M6.500 6.500V13"/>',
  index: '<path d="M3 4h10M3 8h6M3 12h8"/><circle cx="12.300" cy="8" r=".8" fill="currentColor"/>',
  box: '<path d="M2.500 5.300 8 2.500l5.500 2.800v5.400L8 13.500l-5.500-2.800z"/><path d="M2.500 5.300 8 8.200l5.500-2.900M8 8.200v5.300"/>',
  cog: '<circle cx="8" cy="8" r="2.200"/><path d="M8 1.800v2M8 12.200v2M1.800 8h2M12.200 8h2M3.600 3.600 5 5M11 11l1.400 1.400M3.600 12.400 5 11M11 5l1.400-1.400"/>',
  file: '<path d="M4 2.500h5l3 3v8H4z"/><path d="M9 2.500v3h3"/>',
  folder: '<path d="M2.500 4.500c0-.6.400-1 1-1h2.800L7.800 5h4.700c.6 0 1 .4 1 1v5.500c0 .6-.4 1-1 1h-9c-.6 0-1-.4-1-1z"/>',
  camera: '<rect x="2" y="4.500" width="12" height="8.500" rx="1.500"/><circle cx="8" cy="8.700" r="2.300"/><path d="m6 4.500.8-1.500h2.400l.8 1.500"/>',
  history: '<path d="M2.800 8a5.200 5.200 0 1 0 1.600-3.700"/><path d="M2.500 2.500V5H5M8 5v3.200l2.200 1.300"/>',
  filter: '<path d="M2.500 3.500h11L9.500 8.300v3.900l-3 1.300V8.300z"/>',
  warning: '<path d="M8 2.500 14 13H2z"/><path d="M8 6.500v3M8 11.200v.1"/>',
  info: '<circle cx="8" cy="8" r="5.500"/><path d="M8 7.300v3.700M8 5v.1"/>',
  sun: '<circle cx="8" cy="8" r="2.800"/><path d="M8 1.500v1.700M8 12.800v1.700M1.500 8h1.700M12.800 8h1.700M3.400 3.400l1.200 1.200M11.400 11.400l1.200 1.200M3.400 12.600l1.200-1.200M11.400 4.600l1.200-1.200"/>',
  moon: '<path d="M13.200 9.600A5.500 5.500 0 0 1 6.400 2.800a5.500 5.500 0 1 0 6.800 6.800z"/>',
  edit: '<path d="m3 13 .5-2.800 7.600-7.600 2.300 2.300-7.600 7.600zM9.700 4l2.300 2.300"/>',
  lock: '<rect x="3.500" y="7" width="9" height="6.500" rx="1.200"/><path d="M5.500 7V5a2.500 2.500 0 0 1 5 0v2"/>',
  panel: '<rect x="2" y="3" width="12" height="10" rx="1.500"/><path d="M10 3v10"/>',
  compare: '<path d="M5 3v10M5 13l-2-2M5 13l2-2M11 13V3M11 3 9 5M11 3l2 2"/>',
  play: '<path d="M5 3.500 12 8l-7 4.500z"/>',
  up: '<path d="M8 12.500v-9M4.500 7 8 3.500 11.500 7"/>',
  down: '<path d="M8 3.500v9M4.500 9 8 12.500 11.500 9"/>',
  globe: '<circle cx="8" cy="8" r="5.500"/><ellipse cx="8" cy="8" rx="2.300" ry="5.500"/><path d="M2.500 8h11"/>',
  cookie: '<path d="M13.500 8.300A5.500 5.500 0 1 1 7.700 2.500a2.300 2.300 0 0 0 2.800 2.900 2.300 2.300 0 0 0 3 2.900z"/><circle cx="6" cy="7" r=".7" fill="currentColor"/><circle cx="8.300" cy="10.300" r=".7" fill="currentColor"/><circle cx="5.500" cy="10" r=".5" fill="currentColor"/>',
  key: '<circle cx="5.300" cy="10.700" r="2.800"/><path d="m7.300 8.700 5.900-5.900M10.500 5.500l1.700 1.700M12.200 3.800l1.300 1.300"/>',
  clock: '<circle cx="8" cy="8" r="5.500"/><path d="M8 4.800V8l2.200 1.400"/>',
  save: '<path d="M3 3h8l2 2v8H3z"/><path d="M5.500 3v3.300h4.500V3M5.500 13V9.500h5V13"/>',
  command: '<path d="M6 6h4v4H6zM6 6V4.500A1.500 1.500 0 1 0 4.500 6zM10 6V4.500A1.500 1.500 0 1 1 11.500 6zM6 10v1.500A1.500 1.500 0 1 1 4.500 10zM10 10v1.500a1.500 1.500 0 1 0 1.500-1.500z"/>',
  wand: '<path d="m3 13 7.500-7.500M9.200 4.200l2.600 2.600M12.500 2.500v2M11.500 3.500h2M4.500 3v1.600M3.700 3.800h1.600M13 9.500v1.600M12.200 10.300h1.600"/>',
  link: '<path d="M6.800 9.200a2.600 2.600 0 0 0 3.700 0l2-2a2.600 2.600 0 0 0-3.700-3.700l-.8.8"/><path d="M9.200 6.800a2.600 2.600 0 0 0-3.700 0l-2 2a2.600 2.600 0 0 0 3.700 3.700l.8-.8"/>',
};

export const ICON_NAMES = Object.keys(P);
/** Inner SVG markup of an icon (for components that create the <svg> themselves). */
export const iconBody = (name) => P[name] || P.info;

/** SVG markup for an icon. */
export function iconSvg(name, size = 16, cls = '') {
  const body = P[name] || P.info;
  return `<svg class="${cls}" width="${size}" height="${size}" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}

/** The Larder mark: three shelves and one cookie. */
export function brandSvg(size = 20) {
  return `<svg width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true"><rect width="20" height="20" rx="5" fill="var(--accent, #1B5B42)"/><circle cx="6.300" cy="4.900" r="1.700" fill="#E9B93A"/><rect x="3.500" y="7" width="13" height="2.200" rx="1.100" fill="var(--accent-ink, #fff)"/><rect x="3.500" y="11" width="13" height="2.200" rx="1.100" fill="var(--accent-ink, #fff)" opacity=".72"/><rect x="3.500" y="15" width="13" height="2.200" rx="1.100" fill="var(--accent-ink, #fff)" opacity=".45"/></svg>`;
}
