import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';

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

// Minimal Vite config for the Vue example. `@formflowjs/vue` is consumed as a
// workspace dependency; its built `dist/` is resolved through package `exports`.
export default defineConfig({
  plugins: [vue(), leafletLicense()],
});
