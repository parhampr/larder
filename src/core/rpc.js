// Run the page agent in a tab and return its answer.
import { agent } from '../agent/agent.js';
import { api, BROWSER_NAME, IS_FIREFOX } from '../shared/api.js';

export class AgentError extends Error {
  constructor(name, message) {
    super(message);
    this.name = name;
  }
}

function explain(e) {
  const m = (e && e.message) || String(e);
  if (/No tab with id|Invalid tab ID/i.test(m)) return 'The tab was closed.';
  if (/Missing host permission|Cannot access contents of|permission/i.test(m)) return `${BROWSER_NAME} does not let extensions read this page.`;
  if (/error page|Frame with ID 0/i.test(m)) return 'The tab is showing an error page, so there is no site to read.';
  if (/gallery cannot be scripted|cannot be scripted/i.test(m)) return `${BROWSER_NAME} does not let extensions run on its own store pages.`;
  return m;
}

/**
 * Call one agent operation in the top frame of a tab. Throws AgentError.
 * `target` is a site ({tabId, origin}) or a bare tab id. With a site, the agent refuses to run
 * (error name "Moved") when the tab is no longer on that origin.
 * Arguments travel as a JSON string: Chrome rebuilds script arguments with object keys sorted,
 * which would silently reorder the keys of every stored object on its way back into the page.
 */
export async function call(target, op, args = {}, meter) {
  const tabId = target && typeof target === 'object' ? target.tabId : target;
  const expect = (target && typeof target === 'object' && target.origin) || '';
  let res;
  try {
    res = await api.scripting.executeScript({ target: { tabId }, world: IS_FIREFOX ? 'MAIN' : 'ISOLATED', func: agent, args: [op, JSON.stringify(args), expect] });
  } catch (e) {
    throw new AgentError('Unreachable', explain(e));
  }
  const r = res && res[0];
  if (!r || typeof r.result !== 'string') {
    throw new AgentError('Unreachable', (r && r.error && explain(r.error)) || 'The page did not answer. It may still be loading, or the browser blocks extensions here.');
  }
  if (meter) meter(r.result.length);
  let out;
  try { out = JSON.parse(r.result); } catch { throw new AgentError('BadAnswer', 'The page returned something Larder could not read.'); }
  if (!out.ok) throw new AgentError(out.error.name, out.error.message);
  return out.data;
}

/** Run a small function in the tab (isolated world). Used for the prelude marker only. */
export async function run(tabId, func, args = []) {
  const res = await api.scripting.executeScript({ target: { tabId }, func, args });
  return res && res[0] ? res[0].result : undefined;
}
