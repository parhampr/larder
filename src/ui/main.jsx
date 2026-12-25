// Larder UI entry point.
import { render } from 'preact';
import * as bundle from '../shared/bundle.js';
import * as cookiejar from '../core/cookiejar.js';
import * as engine from '../core/engine.js';
import { call } from '../core/rpc.js';
import * as snapshots from '../core/snapshots.js';
import * as transfer from '../core/transfer.js';
import * as undo from '../core/undo.js';
import { api, BROWSER } from '../shared/api.js';
import * as actions from './actions.js';
import { Skeleton } from './components/base.jsx';
import { HintBar, Shelf, SiteState, TopBar } from './components/chrome.jsx';
import { MenuHost, ToastHost } from './components/overlays.jsx';
import { AskHost, DialogHost } from './dialogs/misc.jsx';
import { installKeys } from './keys.js';
import { Palette } from './palette.jsx';
import { get, set, setUi, update, useStore } from './store.js';
import { CacheView } from './views/cache.jsx';
import { CookiesView } from './views/cookies.jsx';
import { IdbView } from './views/idb.jsx';
import { KvView } from './views/kv.jsx';
import { ActivityView, FilesView, FindView, WorkersView } from './views/misc.jsx';
import { SnapshotsView } from './views/snapshots.jsx';

try { const t = localStorage.getItem('larder.theme'); if (t) document.documentElement.dataset.theme = t; } catch { /* first run */ }

function View({ section }) {
  switch (section) {
    case 'cookies': return <CookiesView />;
    case 'local': return <KvView key="local" area="local" />;
    case 'session': return <KvView key="session" area="session" />;
    case 'idb': return <IdbView />;
    case 'cache': return <CacheView />;
    case 'workers': return <WorkersView />;
    case 'files': return <FilesView />;
    case 'snapshots': return <SnapshotsView />;
    case 'activity': return <ActivityView />;
    case 'find': return <FindView />;
    default: return null;
  }
}

function App() {
  const { boot, site, section, layout, surface, busy } = useStore((s) => ({ boot: s.boot, site: s.site, section: s.section, layout: s.layout, surface: s.surface, busy: s.busy }));
  if (boot === 'loading' || !site) return <div class="app" data-layout={layout}><div class="center" style={{ background: 'var(--surface)' }}><div class="grow"><Skeleton rows={12} /></div></div></div>;
  const ok = site.status === 'ready';
  return (
    <div class="app" data-layout={layout} data-surface={surface} data-current={section} data-status={site.status} data-busy={busy ? 'true' : 'false'}>
      <TopBar />
      {ok ? <div class="body"><Shelf /><View section={section} /></div> : <div class="center" style={{ background: 'var(--surface)' }}><SiteState site={site} /></div>}
      {ok && layout === 'wide' && <HintBar />}
      <DialogHost />
      <AskHost />
      <Palette />
      <MenuHost />
      <ToastHost />
    </div>
  );
}

// Handle for the end-to-end tests and for poking around from the console of this page.
globalThis.__larder = { api, browser: BROWSER, get, set, setUi, update, actions, core: { call, engine, transfer, undo, snapshots, cookiejar, bundle } };

installKeys();
render(<App />, document.getElementById('root'));
actions.boot().catch((e) => { console.error(e); actions.toastError(e); set({ boot: 'ready', site: get().site || { status: 'restricted', restriction: { title: 'Larder could not start', body: String((e && e.message) || e) }, key: 'error', url: '' } }); });
