// Build Larder for Chrome and Firefox from one source tree.
//   node scripts/build.mjs            → dist/chrome, dist/firefox and one ZIP each
//   node scripts/build.mjs --no-zip   → skip the ZIPs
import * as esbuild from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const args = new Set(process.argv.slice(2));
const src = (...p) => path.join(root, 'src', ...p);

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    if (ent.name.startsWith('.')) continue;
    const a = path.join(from, ent.name);
    const b = path.join(to, ent.name);
    if (ent.isDirectory()) copyDir(a, b);
    else fs.copyFileSync(a, b);
  }
}

function merge(a, b) {
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (Array.isArray(v) && Array.isArray(out[k])) out[k] = [...out[k], ...v];
    else if (v && typeof v === 'object' && out[k] && typeof out[k] === 'object' && !Array.isArray(v)) out[k] = merge(out[k], v);
    else out[k] = v;
  }
  return out;
}

async function buildFor(browser) {
  const out = path.join(root, 'dist', browser);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  await esbuild.build({
    entryPoints: { 'ui/app': src('ui', 'main.jsx'), background: src('background', 'background.js'), prelude: src('agent', 'prelude.js') },
    outdir: out,
    bundle: true,
    format: 'iife',
    target: ['chrome120', 'firefox128'],
    jsx: 'automatic',
    jsxImportSource: 'preact',
    define: { __BROWSER__: JSON.stringify(browser), __VERSION__: JSON.stringify(pkg.version) },
    minify: false, // the injected agent must keep its exact source; reviewers can read the code
    legalComments: 'none',
    logLevel: 'warning',
  });

  fs.copyFileSync(src('app.html'), path.join(out, 'app.html'));
  fs.mkdirSync(path.join(out, 'ui', 'styles'), { recursive: true });
  fs.copyFileSync(src('ui', 'styles', 'app.css'), path.join(out, 'ui', 'styles', 'app.css'));
  copyDir(src('assets'), path.join(out, 'assets'));
  fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE'));
  fs.copyFileSync(path.join(root, 'THIRD-PARTY.md'), path.join(out, 'THIRD-PARTY.md'));

  const base = JSON.parse(fs.readFileSync(src('manifest.base.json'), 'utf8'));
  const extra = JSON.parse(fs.readFileSync(src(`manifest.${browser}.json`), 'utf8'));
  const manifest = merge(base, extra);
  manifest.version = pkg.version;
  fs.writeFileSync(path.join(out, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

  if (!args.has('--no-zip')) {
    const zip = path.join(root, `larder-${browser}-${pkg.version}.zip`);
    fs.rmSync(zip, { force: true });
    execFileSync('zip', ['-r', '-X', '-q', zip, '.'], { cwd: out });
    console.log(`built ${browser} → dist/${browser} and ${path.basename(zip)} (${(fs.statSync(zip).size / 1024).toFixed(0)} kB)`);
  } else {
    console.log(`built ${browser} → dist/${browser}`);
  }
}

for (const b of ['chrome', 'firefox']) await buildFor(b);
