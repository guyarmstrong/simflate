// Web 3D preview: builds the viewer (ui/src/share/viewer/main.ts) into one
// script, ui/src/share/dist/viewer.js, that the app writes into every shared
// page. Run `npm run viewer` after changing the viewer or the code it shares
// (studio, materials, labels, detail levels); the file is committed.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export default defineConfig({
  root: path.join(root, 'ui'),
  publicDir: false,
  logLevel: 'warn',
  build: {
    outDir: path.join(root, 'ui', 'src', 'share', 'dist'),
    emptyOutDir: false,
    target: 'es2020',
    minify: true,
    sourcemap: false,
    reportCompressedSize: false,
    lib: {
      entry: path.join(root, 'ui', 'src', 'share', 'viewer', 'main.ts'),
      formats: ['iife'],
      name: 'SimflateViewer',
      fileName: () => 'viewer.js',
    },
  },
});
