// Global keyboard shortcuts. Lists and overlays handle their own keys; this covers the rest.
import { closeDialog, closeMenu, closePalette, doRedo, doUndo, openDialog, openPalette, refreshAll, runFind, setSection } from './actions.js';
import { get, setUi } from './store.js';
import { viewKeys } from './views/shared.jsx';

const ORDER = ['cookies', 'local', 'session', 'idb', 'cache', 'workers', 'files', 'snapshots', 'activity'];

export function installKeys() {
  window.addEventListener('keydown', (e) => {
    const s = get();
    const mod = e.metaKey || e.ctrlKey;
    const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    const t = e.target;
    const typing = !!t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable);
    const ready = s.site && s.site.status === 'ready';

    if (mod && key === 'k') { e.preventDefault(); if (s.palette) closePalette(); else openPalette(); return; }
    if (mod && e.shiftKey && key === 'f' && ready) { e.preventDefault(); closePalette(); runFind(''); return; }
    if (s.palette || s.dialog || s.menu) {
      // Overlays handle their own keys when focus is inside them; this catches Escape when it is not.
      if (key === 'Escape') { if (s.menu) closeMenu(); else if (s.palette) closePalette(); else if (!s.busy) closeDialog(); }
      return;
    }
    if (mod && key === 'z' && !typing && ready) { e.preventDefault(); if (e.shiftKey) doRedo(); else doUndo(); return; }
    if (typing || mod || e.altKey) return;

    if (key === '?') { e.preventDefault(); openDialog('shortcuts'); return; }
    if (!ready) return;
    if (key === '/') {
      const input = document.querySelector('.stage .search input');
      if (input) { e.preventDefault(); input.focus(); input.select(); }
    } else if (key === 'n' && viewKeys.add) { e.preventDefault(); viewKeys.add(); } else if (key === 'r') { e.preventDefault(); refreshAll(); } else if (key === 'e') { e.preventDefault(); openDialog('export'); } else if (key === 'i') { e.preventDefault(); openDialog('import'); } else if (/^[1-9]$/.test(key)) { e.preventDefault(); setSection(ORDER[Number(key) - 1]); } else if (key === 'Escape' && s.ui[s.section] && s.ui[s.section].open) { setUi(s.section, { open: false, draft: null }); }
  });
}
