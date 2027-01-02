import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

// Leaflet is BSD-2-Clause: a build that bundles it must carry its notice.
const leafletLicense = (): Plugin => ({
  name: 'leaflet-license',
  generateBundle() {
    this.emitFile({
      type: 'asset',
      fileName: 'THIRD-PARTY-NOTICES.txt',
      source:
        'This build includes Leaflet (https://leafletjs.com) in assets/leaflet-src-*.js.\n\n' +
        readFileSync(createRequire(import.meta.url).resolve('leaflet/LICENSE'), 'utf8'),
    });
  },
});

// Minimal Vite config for the React example. The FormFlow packages are consumed
// as workspace dependencies (built `dist/` is resolved via their `exports`), so
// no extra aliasing is required.
export default defineConfig({
  plugins: [react(), leafletLicense()],
});
