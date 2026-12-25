// Render the Larder mark to PNG icons with the installed Chrome (headless).
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const svg = (s) => `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 20 20"><rect width="20" height="20" rx="4.6" fill="#1B5B42"/><circle cx="6.3" cy="4.9" r="1.75" fill="#E9B93A"/><rect x="3.5" y="7" width="13" height="2.3" rx="1.15" fill="#fff"/><rect x="3.5" y="11" width="13" height="2.3" rx="1.15" fill="#fff" opacity=".74"/><rect x="3.5" y="15" width="13" height="2.3" rx="1.15" fill="#fff" opacity=".48"/></svg>`;
const out = path.resolve('src/assets/icons');
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'icon.svg'), svg(128));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true });
const page = await browser.newPage();
for (const size of [16, 32, 48, 128]) {
  await page.setViewport({ width: size, height: size, deviceScaleFactor: 1 });
  await page.setContent(`<style>html,body{margin:0;background:transparent}</style>${svg(size)}`);
  await page.screenshot({ path: path.join(out, `icon-${size}.png`), omitBackground: true });
}
await browser.close();
console.log('icons written to', out);
