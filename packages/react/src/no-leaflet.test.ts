// @vitest-environment node
import { build } from 'esbuild';
import { expect, it } from 'vitest';

// A map-free app bundles the SDK without Leaflet installed: no SDK code may
// reference the `leaflet` module (a dynamic import() is resolved by bundlers too).
it('builds without leaflet', async () => {
  const result = build({
    entryPoints: ['src/index.tsx'],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'browser',
    logLevel: 'silent',
    external: ['react', 'react-dom', 'react/jsx-runtime'],
    plugins: [
      {
        name: 'no-leaflet',
        setup(b) {
          b.onResolve({ filter: /^leaflet(\/|$)/ }, () => ({ errors: [{ text: 'leaflet is not installed' }] }));
        },
      },
    ],
  });
  await expect(result).resolves.toBeTruthy();
});
