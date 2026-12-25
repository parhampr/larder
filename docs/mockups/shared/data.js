// Shared sample content for the three direction mockups.
window.SITE = { host: 'shop.northwind.dev', origin: 'https://shop.northwind.dev' };
window.SECTIONS = [
  { id: 'cookies', name: 'Cookies', count: 12, key: '1' },
  { id: 'local', name: 'Local', count: 8, key: '2' },
  { id: 'session', name: 'Session', count: 3, key: '3' },
  { id: 'idb', name: 'IndexedDB', count: 2, key: '4' },
  { id: 'cache', name: 'Cache', count: 3, key: '5' },
  { id: 'workers', name: 'Workers', count: 1, key: '6' },
  { id: 'files', name: 'Files', count: 4, key: '7' },
];
const JWT = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJ1XzQyMTciLCJyb2xlIjoiYWRtaW4iLCJleHAiOjE3OTg3NjE2MDB9.q3Zt8hB1xLw9';
window.COOKIES = [
  { name: 'session_id', value: '8f3a9c1d7b2e4f60a5c9e21d', domain: 'shop.northwind.dev', path: '/', exp: 'Session', kind: 'session', size: 34, secure: 1, http: 1, ss: 'Lax' },
  { name: 'auth_token', value: JWT, domain: '.northwind.dev', path: '/', exp: '6 days', kind: 'ok', size: 212, secure: 1, http: 1, ss: 'Strict', type: 'JWT', selected: 1 },
  { name: '__Host-csrf', value: 'b7Qm2xVt9KpL0aZr', domain: 'shop.northwind.dev', path: '/', exp: 'Session', kind: 'session', size: 27, secure: 1, http: 0, ss: 'Strict' },
  { name: 'cart', value: '{"items":[{"sku":"NW-1042","qty":2},{"sku":"NW-0077","qty":1}],"currency":"EUR"}', domain: 'shop.northwind.dev', path: '/', exp: '29 days', kind: 'ok', size: 96, secure: 1, http: 0, ss: 'Lax', type: 'JSON' },
  { name: 'feature_flags', value: 'checkout_v2=1&express_pay=0&new_nav=1', domain: '.northwind.dev', path: '/', exp: '12 hours', kind: 'soon', size: 50, secure: 0, http: 0, ss: 'Lax' },
  { name: 'locale', value: 'en-GB', domain: '.northwind.dev', path: '/', exp: '1 year', kind: 'ok', size: 11, secure: 0, http: 0, ss: 'Lax', pinned: 1 },
  { name: 'consent', value: 'analytics:granted|ads:denied', domain: '.northwind.dev', path: '/', exp: '5 months', kind: 'ok', size: 35, secure: 1, http: 0, ss: 'Lax', pinned: 1 },
  { name: 'ab_checkout', value: 'variant_b', domain: 'shop.northwind.dev', path: '/checkout', exp: '13 days', kind: 'ok', size: 20, secure: 0, http: 0, ss: 'Lax' },
  { name: '_ga', value: 'GA1.2.1193847201.1798200113', domain: '.northwind.dev', path: '/', exp: '1 year', kind: 'ok', size: 30, secure: 0, http: 0, ss: '' },
  { name: '__Secure-refresh', value: 'rt_9Xk2mB7qLp40ZsWv81TnYc', domain: 'auth.northwind.dev', path: '/token', exp: '29 days', kind: 'ok', size: 41, secure: 1, http: 1, ss: 'None' },
  { name: 'widget_pref', value: 'collapsed', domain: 'embed.helpdesk.io', path: '/', exp: '6 days', kind: 'ok', size: 20, secure: 1, http: 0, ss: 'None', part: 1 },
  { name: 'last_seen', value: '1798204500', domain: 'shop.northwind.dev', path: '/', exp: 'Expired', kind: 'expired', size: 19, secure: 0, http: 0, ss: 'Lax', type: 'Time' },
];
window.JWT_PARTS = {
  header: '{\n  "alg": "HS256",\n  "typ": "JWT"\n}',
  payload: '{\n  "sub": "u_4217",\n  "role": "admin",\n  "exp": 1798761600\n}',
};
window.esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
