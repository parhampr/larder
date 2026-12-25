// Re-render every mockup screenshot into docs/mockups/shots.
import { execFileSync } from 'node:child_process';
const M = 'docs/mockups';
const shots = [
  `${M}/direction-a-enamel.html@1280x760:a-wide`, `${M}/direction-a-enamel.html@380x760:a-narrow`,
  `${M}/direction-b-bench.html@1280x760:b-wide`, `${M}/direction-b-bench.html@380x760:b-narrow`,
  `${M}/direction-c-tty.html@1280x760:c-wide`, `${M}/direction-c-tty.html@380x760:c-narrow`,
  `${M}/larder.html#cookies@1280x760:m-cookies-wide`, `${M}/larder.html#cookies.dark@1280x760:m-cookies-wide-dark`,
  `${M}/larder.html#cookies@380x760:m-cookies-narrow`, `${M}/larder.html#cookies.dark@380x760:m-cookies-narrow-dark`,
  `${M}/larder.html#editor@380x760:m-editor-narrow`,
  `${M}/larder.html#idb@1280x760:m-idb-wide`, `${M}/larder.html#idb.dark@1280x760:m-idb-wide-dark`,
  `${M}/larder.html#import@1280x760:m-import-wide`, `${M}/larder.html#import.dark@380x760:m-import-narrow-dark`,
  `${M}/larder.html#compare@1280x760:m-compare-wide`, `${M}/larder.html#compare.dark@1280x760:m-compare-wide-dark`,
  `${M}/larder.html#clear@380x760:m-clear-narrow`, `${M}/larder.html#palette.dark@1280x760:m-palette-wide-dark`,
  `${M}/larder.html#empty@380x760:m-empty-narrow`, `${M}/larder.html#restricted.dark@380x760:m-restricted-narrow-dark`,
];
execFileSync('node', ['scripts/shoot.mjs', `${M}/shots`, ...shots], { stdio: 'inherit' });
