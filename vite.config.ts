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
      // A device that has signed in before will need the app and the dashboard: ask for their files while the page is
      // being read, not after the first script has run. First-time visitors get nothing extra.
      {
        name: 'preload-app-for-returning',
        apply: 'build',
        transformIndexHtml: {
          order: 'post',
          handler(html: string, ctx: {chunk?: {fileName: string}; bundle?: Record<string, unknown>}): string {
            type Chunk = {type: string; fileName: string; imports: string[]; facadeModuleId?: string | null};
            const chunks = (Object.values(ctx.bundle || {}) as Chunk[]).filter((c) => c.type === 'chunk');
            const byName = new Map(chunks.map((c) => [c.fileName, c]));
            const walk = (name: string, seen: Set<string>): Set<string> => {
              if (!seen.has(name)) {
                seen.add(name);
                byName.get(name)?.imports.forEach((next) => walk(next, seen));
              }
              return seen;
            };
            const already = ctx.chunk ? walk(ctx.chunk.fileName, new Set()) : new Set<string>();
            const wanted = new Set<string>();
            for (const c of chunks) {
              if (/\/src\/(App|components\/DashboardTab)\.tsx$/.test((c.facadeModuleId || '').replace(/\\/g, '/'))) walk(c.fileName, wanted);
            }
            const files = [...wanted].filter((f) => !already.has(f)).map((f) => '/' + f);
            // securetoken: where an hour-old sign-in is renewed, which a returning visitor usually needs.
            const script = `<script>try{if(localStorage.getItem('hp-returning')==='1'&&location.pathname.indexOf('/portal/')!==0){${JSON.stringify(files)}.forEach(function(f){var l=document.createElement('link');l.rel='modulepreload';l.crossOrigin='';l.href=f;document.head.appendChild(l)});var p=document.createElement('link');p.rel='preconnect';p.crossOrigin='';p.href='https://securetoken.googleapis.com';document.head.appendChild(p)}}catch(e){}</script>\n    `;
            return html.replace('<script type="module"', () => script + '<script type="module"');
          },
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
