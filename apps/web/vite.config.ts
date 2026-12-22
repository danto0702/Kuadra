import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['flower.svg', 'iconos.svg', 'icons/apple-touch-icon.png'],
      manifest: {
        name: 'Kuadra de PascalIA',
        short_name: 'Kuadra',
        description: 'Seguimiento de cobranzas para tu ruta, incluso sin conexión.',
        lang: 'es-CO',
        theme_color: '#1F1F1F',
        background_color: '#FFFDF7',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,woff}'],
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        // Mapa de fondo: lo que se va mirando queda en caché. No se precargan zonas.
        runtimeCaching: [
          {
            // Estilo y TileJSON cambian con cada versión de las teselas.
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\/(styles\/.*|planet)$/,
            handler: 'StaleWhileRevalidate',
            options: { cacheName: 'mapa-estilo', cacheableResponse: { statuses: [0, 200] } },
          },
          {
            urlPattern: /^https:\/\/tiles\.openfreemap\.org\//,
            handler: 'CacheFirst',
            options: {
              cacheName: 'mapa-teselas',
              expiration: { maxEntries: 600, maxAgeSeconds: 30 * 24 * 60 * 60 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
});
