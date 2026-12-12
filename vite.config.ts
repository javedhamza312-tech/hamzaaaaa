import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    plugins: [
      react(),
      tailwindcss(),
      // Lists the build's own script and style files so the service worker can keep the whole app on the
      // device after the first visit (opening it with no internet then works). Heavy export-only libraries are left out.
      {
        name: 'asset-list',
        apply: 'build',
        generateBundle(_options: unknown, bundle: Record<string, {fileName: string}>): void {
          const heavy = /(xlsx|jspdf|html2canvas|purify|index\.es)-/;
          const files = Object.values(bundle)
            .map((item) => item.fileName)
            .filter((name) => /\.(js|css)$/.test(name) && !heavy.test(name))
            .map((name) => '/' + name)
            .sort();
          (this as unknown as {emitFile(file: {type: string; fileName: string; source: string}): void}).emitFile({
            type: 'asset',
            fileName: 'asset-list.json',
            source: JSON.stringify(files),
          });
        },
      },
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(__dirname, 'dist');
          const srcAssets = path.resolve(__dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    build: {
      rolldownOptions: {
        output: {
          // Libraries change rarely: separate files stay cached on the visitor's device between releases.
          codeSplitting: {
            groups: [
              { name: 'vendor-react', test: /node_modules[\/](react|react-dom|scheduler)[\/]/ },
              // Sign-in (small) and the database (large) are separate files: the sign-in page needs only the first.
              { name: 'vendor-firebase-auth', test: /node_modules[\/](@firebase|firebase)[\/](app|app-check|auth|util|logger|component)[\/]|node_modules[\/]idb[\/]/ },
              { name: 'vendor-firestore', test: /node_modules[\/](@firebase|firebase)[\/](firestore|functions|webchannel-wrapper)[\/]|node_modules[\/]@grpc[\/]/ },
            ],
          },
        },
      },
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
        // The database library carries a large regular-expression engine used only by its "pipeline" queries,
        // which this app does not make. A tiny stand-in keeps it out of the first download.
        're2js': path.resolve(__dirname, 'src/lib/re2jsStub.ts'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
