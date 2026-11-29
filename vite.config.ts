import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {PWA_MANIFEST} from './shared/pwaManifest';

const DEV_FALLBACK_SW = `// NablaMD dev-mode PWA service worker (active when HMR is disabled)
const CACHE_NAME = 'nablamd-dev-shell-v1';

self.addEventListener('install', (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (
    url.pathname.startsWith('/api/') ||
    url.pathname.startsWith('/__') ||
    url.pathname === '/s' ||
    url.pathname.startsWith('/s/')
  ) {
    return;
  }

  // Network-first handler so dev edits are always fresh while satisfying PWA installability.
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then((res) => {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy)).catch(() => {});
          return res;
        })
        .catch(() => caches.match(req).then((cached) => cached || caches.match('/')))
    );
  }
});
`;

export default defineConfig(() => {
  const hmrDisabled = process.env.DISABLE_HMR === 'true';

  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        useCredentials: true,
        includeAssets: ['icon.svg', 'apple-touch-icon.png'],
        manifest: PWA_MANIFEST,
        workbox: {
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff,woff2}'],
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/__/, /^\/api\//, /^\/s(?:\/|$)/],
          cleanupOutdatedCaches: true,
          runtimeCaching: [
            {
              urlPattern: /^\/api\/.*/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^\/s(?:\/|$)/i,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /^https:\/\/fonts\.googleapis\.com\/.*/i,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'google-fonts-stylesheets',
              },
            },
            {
              urlPattern: /^https:\/\/fonts\.gstatic\.com\/.*/i,
              handler: 'CacheFirst',
              options: {
                cacheName: 'google-fonts-webfonts',
                expiration: {
                  maxEntries: 30,
                  maxAgeSeconds: 60 * 60 * 24 * 365,
                },
                cacheableResponse: {
                  statuses: [0, 200],
                },
              },
            },
          ],
        },
        devOptions: {
          // vite-plugin-pwa dev registration relies on import.meta.hot.send(), which throws when HMR is disabled.
          enabled: !hmrDisabled,
          type: 'module',
        },
      }),
      // When HMR is disabled in dev (AI Studio preview), vite-plugin-pwa devOptions are off.
      // Serve manifest.webmanifest + /sw.js and inject the manifest link so mobile PWA install still works.
      ...(hmrDisabled
        ? [
            {
              name: 'pwa-no-hmr-fallback',
              apply: 'serve' as const,
              transformIndexHtml(html: string) {
                if (html.includes('rel="manifest"')) return html;
                return html.replace(
                  '</head>',
                  '  <link rel="manifest" href="/manifest.webmanifest" crossorigin="use-credentials" />\n  </head>'
                );
              },
              configureServer(server: {
                middlewares: {
                  use: (
                    fn: (
                      req: {url?: string; method?: string},
                      res: {
                        statusCode: number;
                        setHeader: (k: string, v: string) => void;
                        end: (body?: string) => void;
                      },
                      next: () => void
                    ) => void
                  ) => void;
                };
              }) {
                const manifestJson = JSON.stringify(PWA_MANIFEST);
                server.middlewares.use((req, res, next) => {
                  const pathname = (req.url || '').split('?')[0];
                  if (pathname === '/manifest.webmanifest') {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    res.end(manifestJson);
                    return;
                  }
                  if (pathname === '/sw.js') {
                    res.statusCode = 200;
                    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
                    res.setHeader('Cache-Control', 'no-cache');
                    res.setHeader('Service-Worker-Allowed', '/');
                    res.end(DEV_FALLBACK_SW);
                    return;
                  }
                  next();
                });
              },
            },
          ]
        : []),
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
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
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
