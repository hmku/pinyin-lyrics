import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// PWA: installable app + offline support. See CLAUDE.md "PWA / service worker".
export default defineConfig({
  build: { outDir: 'dist' },
  plugins: [
    VitePWA({
      registerType: 'autoUpdate', // new deploy -> new sw.js precache manifest -> skipWaiting + clientsClaim
      injectRegister: 'script-defer',
      includeAssets: ['icons/apple-touch-icon.png'],
      manifest: {
        name: 'Pinyin Lyrics',
        short_name: '歌詞',
        description: 'Chinese pop lyrics with pinyin, duet singer colours and guitar chords.',
        lang: 'zh-Hant',
        start_url: '/',
        scope: '/',
        display: 'standalone',
        theme_color: '#b3402a',
        background_color: '#faf8f4',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // App shell + song metadata. Chords are runtime-cached (they change often and many are missing).
        globPatterns: ['**/*.{js,css,html}', 'songs.json', 'parts.json', 'sections.json'], // + manifest, icons (added by the plugin),
        globIgnores: ['chords/**'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        // Only real navigations get index.html; data files must keep their own status (missing chords = 404).
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/chords\//, /^\/songs\.json$/, /^\/parts\.json$/, /^\/sections\.json$/, /^\/api\//, /\.[a-z0-9]+$/i],
        runtimeCaching: [
          {
            urlPattern: ({ url, sameOrigin }) => sameOrigin && url.pathname.startsWith('/chords/'),
            handler: 'StaleWhileRevalidate',
            options: {
              cacheName: 'chords',
              // cache only real chord files (some hosts answer a missing file with an HTML page)
              plugins: [{
                cacheWillUpdate: async ({ response }) =>
                  (response && response.status === 200 && (response.headers.get('content-type') || '').includes('json') ? response : null),
              }],
            },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://lrclib.net' && url.pathname.startsWith('/api/get/'),
            handler: 'CacheFirst',
            options: {
              cacheName: 'lrclib-lyrics',
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 1000, maxAgeSeconds: 365 * 24 * 3600 },
            },
          },
          {
            urlPattern: ({ url }) => url.origin === 'https://lrclib.net' && url.pathname.startsWith('/api/search'),
            handler: 'NetworkFirst',
            options: {
              cacheName: 'lrclib-search',
              networkTimeoutSeconds: 6,
              cacheableResponse: { statuses: [0, 200] },
              expiration: { maxEntries: 100, maxAgeSeconds: 30 * 24 * 3600 },
            },
          },
        ],
      },
    }),
  ],
});
