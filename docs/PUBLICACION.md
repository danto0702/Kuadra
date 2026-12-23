# Publicación

- Dirección: `https://kuadra.pascalia.lat`. Proyecto `kuadra` en Railway, servicio `web`.
- Railway construye el `Dockerfile` de la raíz y sirve `apps/web/dist` con Caddy (`deploy/Caddyfile`).
- Cada push a la rama conectada publica una versión nueva.
- La política de seguridad de contenido (CSP) está en `deploy/Caddyfile`. Un servicio externo nuevo (mapa, pagos, analítica) hay que agregarlo allí o el navegador lo bloquea.
- `X-Robots-Tag: noindex` mantiene la app fuera de buscadores. Se quita al lanzar, cuando el abogado apruebe los textos legales.
- Probar en local: `caddy run --config deploy/Caddyfile --adapter caddyfile` con `PORT` y `RAIZ=apps/web/dist`, y luego `E2E_PUERTO=<puerto> node e2e/e2e.mjs` desde `apps/web`.
