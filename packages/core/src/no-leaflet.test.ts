import { build } from 'esbuild';
import { describe, expect, it } from 'vitest';

// An app without a map or payments bundles the SDK without Leaflet or Stripe.js
// installed: no SDK code may reference those modules at runtime (a dynamic
// import() is resolved by bundlers too); types only are fine.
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
          b.onResolve({ filter: /^(leaflet|@stripe\/stripe-js)(\/|$)/ }, (args) => ({ errors: [{ text: `${args.path} is not installed` }] }));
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
