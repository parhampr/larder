// WCAG contrast ratios for the text/background pairs Larder uses, read from app.css.
//   node scripts/contrast.mjs   → exits 1 if any text pair is below 4.5:1
import fs from 'node:fs';

const css = fs.readFileSync(new URL('../src/ui/styles/app.css', import.meta.url), 'utf8');
const block = (re) => Object.fromEntries([...css.match(re)[1].matchAll(/--([\w-]+):\s*(#[0-9A-Fa-f]{6})/g)].map((m) => [m[1], m[2]]));
const light = block(/:root\s*{([\s\S]*?)\n}/);
const dark = { ...light, ...block(/\[data-theme='dark'\]\s*{([\s\S]*?)\n}/) };
const lum = (hex) => { const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// [foreground, background, what]
const PAIRS = [
  ['ink', 'surface', 'text on lists'], ['ink', 'raised', 'text on inputs and editor'], ['ink', 'bg', 'text on the shelf'],
  ['ink2', 'surface', 'secondary text'], ['ink2', 'raised', 'secondary text on editor'], ['ink2', 'bg', 'secondary text on the shelf'], ['ink2', 'sunken', 'secondary text on notes'],
  ['ink3', 'surface', 'hints and placeholders'], ['ink3', 'raised', 'hints on editor'], ['ink3', 'bg', 'hint bar'],
  ['accent-ink', 'accent', 'primary button, active ticket'], ['accent-text', 'accent-soft', 'selected row, success note'], ['accent-text', 'surface', 'links'],
  ['warn', 'warn-soft', 'expiring-soon stamp, warning note'], ['danger', 'danger-soft', 'expired stamp, error note'], ['danger', 'raised', 'destructive button text'],
  ['info', 'info-soft', 'JSON tag, partitioned flag'], ['plum', 'plum-soft', 'JWT tag, HttpOnly flag'],
  ['j-key', 'surface', 'tree keys'], ['j-str', 'surface', 'tree strings'], ['j-num', 'surface', 'tree numbers'], ['j-lit', 'surface', 'tree literals'], ['j-tag', 'surface', 'type tags'],
  ['surface', 'ink', 'pressed segment, toast'],
  ['ink', 'accent-soft', 'selection bar text and actions'], ['ink2', 'accent-soft', 'selection bar count'], ['danger', 'accent-soft', 'selection bar Delete'],
  ['ink', 'row-sel', 'selected row text'], ['ink2', 'row-sel', 'selected row values'], ['ink3', 'row-sel', 'selected row hints'], ['warn', 'row-sel', 'pin on a selected row'],
];
let bad = 0;
for (const [name, t] of [['Enamel (light)', light], ['Cellar (dark)', dark]]) {
  console.log(`\n${name}`);
  for (const [fg, bg, what] of PAIRS) {
    const r = ratio(t[fg], t[bg]);
    if (r < 4.5) bad++;
    console.log(`  ${r < 4.5 ? '✗' : '✓'} ${r.toFixed(2).padStart(5)}:1  ${what} (${fg} on ${bg})`);
  }
}
// white text on the solid danger button is the same in both themes
for (const [name, t] of [['light', light], ['dark', dark]]) { const r = ratio('#FFFFFF', t['danger-solid']); if (r < 4.5) bad++; console.log(`\n  ${r < 4.5 ? '✗' : '✓'} ${r.toFixed(2)}:1  white on the solid destructive button (${name})`); }
console.log(bad ? `\n${bad} pair(s) below 4.5:1` : '\nAll text pairs are at least 4.5:1');
process.exit(bad ? 1 : 0);
