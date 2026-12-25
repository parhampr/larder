// Local test site for the end-to-end run. Two ports: the site, and a second origin for an opaque response.
//   node test/site/server.mjs [port]      → http://localhost:8931
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.argv[2]) || 8931;
const OPAQUE_PORT = PORT + 1;
const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1XzQyMTciLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE3OTg3NjE2MDB9.q3Zt8hB1xLw9';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const page = (title, body, script = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<style>body{font:15px/1.5 system-ui;margin:40px;max-width:60ch;color:#12241b;background:#fafbf9}h1{font-size:22px}code{background:#e8ede7;padding:1px 5px;border-radius:3px}nav a{margin-right:12px}</style></head>
<body><h1>${title}</h1><nav><a href="/">Home</a><a href="/seed">Seed</a><a href="/csp">CSP page</a><a href="/blocked">Holds a database open</a><a href="/checkout/">Checkout</a></nav>${body}
<script>window.OPAQUE_PORT=${OPAQUE_PORT}</script><script src="/site.js"></script>${script}</body></html>`;

const SEED_COOKIES = [
  'session_id=8f3a9c1d7b2e4f60a5c9e21d; Path=/; HttpOnly; SameSite=Lax',
  `auth_token=${JWT}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=518400`,
  'theme=dark; Path=/; Max-Age=31536000',
  'cart=%7B%22items%22%3A2%2C%22currency%22%3A%22EUR%22%7D; Path=/checkout; Max-Age=2592000',
  '__Host-csrf=b7Qm2xVt9KpL0aZr; Path=/; Secure; SameSite=Strict',
  'widget_pref=collapsed; Path=/; Secure; SameSite=None; Partitioned; Max-Age=86400',
  'feature_flags=checkout_v2%3D1%26express_pay%3D0; Path=/; Max-Age=43000',
  'plain=1; Path=/',
];

let flips = 0;
const server = http.createServer((req, res) => {
  const url = new URL(req.url, `http://localhost:${PORT}`);
  const send = (status, type, body, headers = {}) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store', ...headers }); res.end(body); };
  if (url.pathname === '/site.js') return send(200, 'text/javascript', fs.readFileSync(path.join(here, 'site.js')));
  if (url.pathname === '/sw.js') return send(200, 'text/javascript', 'self.addEventListener("install",()=>self.skipWaiting());self.addEventListener("activate",(e)=>e.waitUntil(self.clients.claim()));self.addEventListener("fetch",()=>{});');
  if (url.pathname === '/cookies') return send(200, 'application/json', JSON.stringify({ cookie: req.headers.cookie || '' }));
  if (url.pathname === '/favicon.ico') return send(204, 'image/x-icon', '');
  if (url.pathname === '/seed') return send(200, 'text/html', page('Northwind test shop: seeding', '<p id="status">Seeding…</p>', '<script>seed().then(()=>{document.title="seeded";document.getElementById("status").textContent="Seeded."},(e)=>{document.title="seed failed";document.getElementById("status").textContent=String(e&&e.stack||e)})</script>'), { 'set-cookie': SEED_COOKIES });
  if (url.pathname === '/csp') return send(200, 'text/html', page('Strict CSP page', '<p>This page forbids inline scripts and requires Trusted Types.</p>').replace(/<script>window\.OPAQUE_PORT=\d+<\/script>/, ''), { 'content-security-policy': "default-src 'self'; script-src 'self'; object-src 'none'; require-trusted-types-for 'script'" });
  if (url.pathname === '/blocked') return send(200, 'text/html', page('Holds a database open', '<p>This page opens <code>held-db</code> and never closes it.</p>', '<script>const r=indexedDB.open("held-db",1);r.onupgradeneeded=()=>{r.result.createObjectStore("things",{keyPath:"id"})};r.onsuccess=()=>{window.__held=r.result;const tx=r.result.transaction("things","readwrite");tx.objectStore("things").put({id:1,name:"kept open"});tx.oncomplete=()=>{document.title="holding"}}</script>'));
  // like /blocked, but opens without a version number, as libraries that let the database grow do
  if (url.pathname === '/holds') return send(200, 'text/html', page('Holds a database open, any version', '<p>This page opens <code>held2</code> at whatever version it has and never closes it.</p>', '<script>const r=indexedDB.open("held2");r.onupgradeneeded=()=>{if(!r.result.objectStoreNames.contains("things"))r.result.createObjectStore("things",{keyPath:"id"})};r.onsuccess=()=>{window.__held=r.result;const tx=r.result.transaction("things","readwrite");tx.objectStore("things").put({id:1,name:"kept open"});tx.oncomplete=()=>{document.title="holding"}}</script>'));
  // every second request is answered with a redirect to another origin, like an app that sends you to its login host
  if (url.pathname === '/flip') {
    flips++;
    if (flips % 2 === 1) return send(200, 'text/html', page('Moves to another host on reload', '<p>Reload this page and it redirects to 127.0.0.1.</p>'));
    res.writeHead(302, { location: `http://127.0.0.1:${PORT}/`, 'cache-control': 'no-store' });
    return res.end();
  }
  // a page that takes a while to arrive, so a reload is still under way when the test switches tabs
  if (url.pathname === '/slow') return void setTimeout(() => send(200, 'text/html', page('Slow page', '<p>This page takes 1.5 seconds to arrive.</p>')), 1500);
  if (url.pathname === '/' || url.pathname === '/checkout/') return send(200, 'text/html', page('Northwind test shop', '<p>A page for testing Larder. It writes nothing by itself; open <a href="/seed">/seed</a> to fill every kind of storage.</p>'));
  return send(404, 'text/plain', 'not found');
});
server.listen(PORT, () => console.log(`test site on http://localhost:${PORT}`));
http.createServer((req, res) => { res.writeHead(200, { 'content-type': 'image/png' }); res.end(PNG); }).listen(OPAQUE_PORT);
