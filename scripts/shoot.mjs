// Render HTML files to PNG with the installed Chrome (headless).
// usage: node scripts/shoot.mjs <out-dir> <file.html[#hash][@WxH][:name]> ...
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const CHROME = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const [outDir, ...specs] = process.argv.slice(2);
const browser = await puppeteer.launch({ executablePath: CHROME, headless: true, args: ['--allow-file-access-from-files'] });
try {
  for (const spec of specs) {
    const m = spec.match(/^(.*?)(?:@(\d+)x(\d+))?(?::([\w-]+))?$/);
    const [, file, w = '1280', h = '800', name] = m;
    const [fp, hash] = file.split('#');
    const page = await browser.newPage();
    await page.setViewport({ width: +w, height: +h, deviceScaleFactor: 2 });
    const scheme = hash && hash.includes('dark') ? 'dark' : 'light';
    await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: scheme }]);
    page.on('pageerror', (e) => console.log('PAGE ERROR', spec, e.message));
    page.on('console', (m) => m.type() === 'error' && console.log('CONSOLE', spec, m.text()));
    await page.goto(pathToFileURL(path.resolve(fp)).href + (hash ? '#' + hash : ''));
    await page.evaluate(() => document.fonts.ready);
    await new Promise((r) => setTimeout(r, 150));
    const out = path.join(outDir, (name || path.basename(fp, '.html') + `-${w}`) + '.png');
    await page.screenshot({ path: out });
    console.log('wrote', out);
    await page.close();
  }
} finally {
  await browser.close();
}
