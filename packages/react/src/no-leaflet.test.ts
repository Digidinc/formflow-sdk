// @vitest-environment node
import { build } from 'esbuild';
import { expect, it } from 'vitest';

// An app without a map or payments bundles the SDK without Leaflet or Stripe.js
// installed: no SDK code may reference those modules at runtime (a dynamic
// import() is resolved by bundlers too); types only are fine.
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
          b.onResolve({ filter: /^(leaflet|@stripe\/stripe-js)(\/|$)/ }, (args) => ({ errors: [{ text: `${args.path} is not installed` }] }));
        },
      },
    ],
  });
  await expect(result).resolves.toBeTruthy();
});
