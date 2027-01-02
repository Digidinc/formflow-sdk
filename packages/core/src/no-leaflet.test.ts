import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

// A map-free app bundles the SDK without Leaflet installed: no SDK code may
// reference the `leaflet` module (a dynamic import() is resolved by bundlers too).
export async function bundleWithoutLeaflet(entry: string, external: string[] = []) {
  return build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
    external,
    plugins: [
      {
        name: 'no-leaflet',
        setup(b) {
          b.onResolve({ filter: /^leaflet(\/|$)/ }, () => ({ errors: [{ text: 'leaflet is not installed' }] }));
        },
      },
    ],
  });
}

describe('builds without leaflet', () => {
  it('core', async () => {
    await expect(bundleWithoutLeaflet('src/index.ts')).resolves.toBeTruthy();
  });
});
