import { defineConfig } from 'vitest/config';
import type { Connect, Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

const vacio = new URL('./src/datos/vacio.ts', import.meta.url).pathname;

// Páginas estáticas de `public/`: se sirven como archivos, nunca con la app.
const LEGALES =
  'politica-de-datos|terminos|reembolsos|politica-de-cookies|eliminar-mis-datos|aviso-legal';

/** En `vite dev` y `vite preview`, `/terminos` y `/terminos/` sirven su página como en un hosting. */
function paginasLegales(): Plugin {
  const ruta = new RegExp(`^/(${LEGALES})(/?)(\\?.*)?$`);
  const atender = (
    req: { url?: string },
    res: { statusCode: number; setHeader(n: string, v: string): void; end(): void },
    seguir: () => void,
  ) => {
    const m = ruta.exec(req.url ?? '');
    if (!m) return seguir();
    const [, pagina, barra, consulta = ''] = m;
    if (!barra) {
      res.statusCode = 301;
      res.setHeader('Location', `/${pagina}/${consulta}`);
      return res.end();
    }
    req.url = `/${pagina}/index.html${consulta}`;
    seguir();
  };
  // Sin @types/node en este paquete, los tipos de la petición se declaran arriba.
  const usar = atender as unknown as Connect.NextHandleFunction;
  return {
    name: 'kuadra-paginas-legales',
    configureServer: (s) => void s.middlewares.use(usar),
    configurePreviewServer: (s) => void s.middlewares.use(usar),
  };
}

export default defineConfig({
  resolve: {
    // jsPDF las pide solo para .html() y SVG, que Kuadra no usa: fuera del build y del precache.
    alias: { html2canvas: vacio, dompurify: vacio, canvg: vacio },
  },
  plugins: [
    paginasLegales(),
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['logo/*.svg', 'iconos.svg', 'icons/kuadra-apple-touch.png'],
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
          { src: '/icons/kuadra-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
          { src: '/icons/kuadra-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
          {
            src: '/icons/kuadra-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        // Las caras de Pascalbot: la ayuda también funciona sin señal.
        globPatterns: ['**/*.{js,css,html,svg,png,woff2,woff}', 'pascalbot/*.webp'],
        // Excel solo se genera con señal (hay que traer los datos): no ocupa el precache.
        // El lector de QR solo sirve al cargar una imagen para guardarla, y eso exige señal.
        // Las páginas legales usan sus propias copias de las fuentes: sin señal caen a la del sistema.
        globIgnores: ['**/excel-*.js', '**/lector-qr-*.js', 'fuentes/**'],
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [new RegExp(`^/(${LEGALES})(/|\\?|$)`)],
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
