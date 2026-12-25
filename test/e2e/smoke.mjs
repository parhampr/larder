// Quick smoke check: does the extension load, attach to the test site and read every data type?
//   node test/e2e/smoke.mjs chrome|firefox [outDir]
import fs from 'node:fs';
import path from 'node:path';
import { launch, openApp, openSite, startSite, state, shot, sleep, SITE } from './lib.mjs';

const name = process.argv[2] || 'chrome';
const out = process.argv[3] || path.join('test', 'out', name);
fs.mkdirSync(out, { recursive: true });
const site = await startSite();
const b = await launch(name);
let code = 0;
try {
  console.log(name, b.version);
  const tab = await openSite(b, '/seed');
  await tab.waitForFunction(() => document.title === 'seeded' || document.title === 'seed failed', { timeout: 30000 });
  console.log('seed:', await tab.title(), await tab.evaluate(() => document.getElementById('status').textContent));
  await openSite(b, '/', tab);
  const p = await openApp(b, SITE);
  await sleep(1500);
  console.log(JSON.stringify(await state(p, '({status: s.site.status, host: s.site.host, store: s.site.storeId, counts: s.counts, agentError: s.agentError, cookies: s.cookies.items.map(c => c.name), usage: s.usage && s.usage.usage, layout: s.layout, theme: s.theme})'), null, 1));
  console.log('errors:', p.__errors);
  await shot(p, path.join(out, 'smoke-wide.png'));
} catch (e) { console.error('SMOKE FAILED', e); code = 1; } finally { await b.close(); site.kill(); }
process.exit(code);
