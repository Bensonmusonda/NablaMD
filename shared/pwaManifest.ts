/**
 * Single source of truth for the NablaMD Web App Manifest.
 * Used by both `vite-plugin-pwa` (production build + HMR dev) and the
 * no-HMR dev middleware fallback in `vite.config.ts`.
 */
export const PWA_MANIFEST = {
  id: '/',
  name: 'NablaMD',
  short_name: 'NablaMD',
  description:
    'Fast, mobile-first Markdown and KaTeX workspace with real-time inline rendering, cloud-synced project directories, AI assistance, and extensible syntax plugins.',
  theme_color: '#0E0F12',
  background_color: '#FFFFFF',
  display: 'standalone' as const,
  orientation: 'any' as const,
  scope: '/',
  start_url: '/',
  categories: ['productivity', 'utilities'],
  icons: [
    {
      src: '/pwa-192x192.png',
      sizes: '192x192',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'any',
    },
    {
      src: '/pwa-maskable-512x512.png',
      sizes: '512x512',
      type: 'image/png',
      purpose: 'maskable',
    },
  ],
};
