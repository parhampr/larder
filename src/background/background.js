// Background: decides what the toolbar button opens. Everything else happens in the UI page.
/* global __BROWSER__ */
const api = globalThis.browser ?? globalThis.chrome;
const IS_FIREFOX = __BROWSER__ === 'firefox';

async function applySurface() {
  let surface = 'panel';
  try { const { settings } = await api.storage.local.get('settings'); if (settings && settings.toolbarOpens) surface = settings.toolbarOpens; } catch { /* defaults */ }
  try { await api.action.setPopup({ popup: surface === 'popup' ? 'app.html?surface=popup' : '' }); } catch { /* ignore */ }
  if (api.sidePanel && api.sidePanel.setPanelBehavior) {
    try { await api.sidePanel.setPanelBehavior({ openPanelOnActionClick: surface === 'panel' }); } catch { /* ignore */ }
  }
}

function openWorkbench(tab) {
  if (!tab) return;
  api.tabs.create({ url: api.runtime.getURL(`app.html?surface=tab&tab=${tab.id}`), index: tab.index + 1, windowId: tab.windowId });
}

api.runtime.onInstalled.addListener(applySurface);
api.runtime.onStartup.addListener(applySurface);
api.storage.onChanged.addListener((changes, area) => { if (area === 'local' && changes.settings) applySurface(); });

// Fires only when no popup is set. Chrome opens the side panel by itself (panel behaviour);
// Firefox needs toggle() to be called synchronously inside this user-gesture handler.
api.action.onClicked.addListener((tab) => {
  if (IS_FIREFOX && api.sidebarAction) api.sidebarAction.toggle();
  else if (!api.sidePanel) openWorkbench(tab);
});

api.commands.onCommand.addListener(async (command) => {
  if (command !== 'open-workbench') return;
  const [tab] = await api.tabs.query({ active: true, lastFocusedWindow: true });
  openWorkbench(tab);
});
