// Export, import and clear, built on the engine.
import { api, BROWSER, VERSION, browserVersion } from '../shared/api.js';
import { bundleFileName, bundleToBlob, makeBundle } from '../shared/bundle.js';
import { captureData, clearImages, finishBlocked, importImages } from './engine.js';
import { mutate } from './undo.js';

export const generator = () => ({ name: 'Larder', version: VERSION, browser: BROWSER, browserVersion: browserVersion() });

/** Capture the ticked types into a bundle. → {bundle, errors} */
export async function buildBundle(ctx, types) {
  const { data, errors } = await captureData(ctx, types);
  return { bundle: makeBundle({ site: ctx.site, data, generator: generator(), covers: { cookieScope: ctx.scope, embedded: ctx.embedded } }), errors };
}

/** Save a Blob as a file through the downloads API, falling back to a link click. */
export async function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const revoke = () => setTimeout(() => URL.revokeObjectURL(url), 120000);
  try {
    if (!api.downloads || !api.downloads.download) throw new Error('no downloads API');
    await api.downloads.download({ url, filename, saveAs: false, conflictAction: 'uniquify' });
    revoke();
    return 'downloads';
  } catch {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    revoke();
    return 'link';
  }
}

export async function exportToFile(ctx, { types, gzip, suffix }) {
  const { bundle, errors } = await buildBundle(ctx, types);
  const blob = await bundleToBlob(bundle, { gzip });
  const name = bundleFileName(ctx.site.host, new Date(), gzip, suffix);
  const via = await saveBlob(blob, name);
  return { bundle, blob, name, errors, via };
}

/** Import bundle data. One undo step for the whole import. */
export async function runImport(ctx, data, { types, mode, label, source }) {
  const images = await importImages(ctx, data, types, mode, source);
  return mutate(ctx, { label, images });
}

export async function runClear(ctx, { types, pins, label = 'Clear site data' }) {
  const images = await clearImages(ctx, types, pins);
  return mutate(ctx, { label, images });
}

export { finishBlocked };
