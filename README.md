# Kuadra de PascalIA

Kuadra es un SaaS de seguimiento a cobranzas (créditos y ventas a crédito) para cobradores y organizaciones. Es una PWA que funciona primero en el celular (Android e iOS) y también en computador, pensada para trabajar sin conexión.

Estado: **etapas 0 a 7 hechas** y desplegadas en el servidor; sigue la 8 (planes, suscripciones y administración de la plataforma). Plan completo en [`docs/PLAN.md`](docs/PLAN.md) y diseño en [`docs/DISENO.md`](docs/DISENO.md).

## Estructura

- `apps/web`: PWA React 19 + TypeScript + Vite (app del cobrador y panel administrativo).
- `packages/dominio` (`@kuadra/dominio`): lógica pura compartida (dinero en pesos enteros, UUID v7).
- `supabase/`: migraciones y políticas RLS, funciones y pruebas.
- `docs/`: plan, diseño, especificación y capturas.

## App del cobrador (etapa 3)

La app (`apps/web`) trabaja primero en el teléfono y sincroniza después:

- **Datos** (`src/datos`): Dexie (IndexedDB) con clientes, créditos, cuotas, cobros, gastos, novedades y una cola de salida (`outbox`) idempotente que se escribe en la misma transacción que el efecto local. El sincronizador sube la cola en orden (reintento exponencial ante red o 5xx, rechazo definitivo ante 4xx) y vuelve a descargar la ruta. El saldo mostrado es provisional y usa el mismo FIFO de `@kuadra/dominio`. Las fotos de comprobantes y recibos suben después de sus registros (fase 2) al bucket privado `kuadra-comprobantes`.
- **Servidor**: la interfaz `ApiKuadra` tiene dos implementaciones, `ApiSupabase` (schema `kuadra`, contrato en [`docs/CONTRATO_API.md`](docs/CONTRATO_API.md)) y `ApiSimulada` (memoria, datos ficticios). Los valores por defecto del proyecto Supabase están en `src/datos/apiSupabase.ts` y se pueden cambiar con `VITE_SUPABASE_URL` y `VITE_SUPABASE_PUBLISHABLE_KEY`.
- **Seguridad** (`src/seguridad`): acceso con usuario y PIN de 6 dígitos contra `kuadra-acceso`; la sesión se guarda cifrada (AES-GCM, llave PBKDF2-SHA256 de 310.000 iteraciones derivada del PIN) y se desbloquea sin conexión. Huella o rostro opcionales con WebAuthn PRF. Bloqueo a los 5 minutos de inactividad y borrado de datos locales tras 5 PIN fallidos, o si el servidor revoca la sesión. La base local va cifrada fila por fila (`docs/SEGURIDAD_LOCAL.md`).
- **Modo demostración**: abre `/?demo=1` (o toca "Probar con datos de demostración" en el acceso). Usuario `demo`, PIN `123456`, base local propia y datos ficticios marcados; nada toca el servidor real.

Las pruebas de extremo a extremo (`apps/web/e2e`) recorren una jornada completa en modo avión con `ApiSimulada`. Las capturas de la etapa 3 están en `docs/capturas/etapa3-*.png`.

## Verificación y oficina (etapa 4)

- `/verificacion` (administrador y supervisor): bandeja de comprobantes con alertas de riesgo y atajos de teclado (A aprobar, R rechazar, J/K navegar, Z deshacer, ? ayuda). Cada decisión espera 5 s antes de enviarse.
- Ficha del cliente: "Registrar pago de oficina" para lo que llega por WhatsApp, banco o mostrador.
- Dueños y administradores entran con "Entrar con correo" y crean un PIN local del dispositivo.
- La demostración entra como administradora y trae comprobantes ficticios marcados "DEMO".

## Caja (etapa 5)

Apertura, entregas parciales, precierre sin señal, arqueo ciego, cierre con tratamiento de la diferencia y cuenta del cobrador. Reglas en [`docs/CAJA.md`](docs/CAJA.md).

En la demostración, `/?demo=1&rol=cobrador` entra como cobrador y `&ciego=1` activa el arqueo ciego. `CAPTURAS=1 npm run e2e` regenera `docs/capturas/etapa5-*.png`.

## Mapa y orden de ruta (etapa 6)

`/mapa` (todos los roles): paradas de hoy sobre un mapa (MapLibre + OpenFreeMap), orden manual o por cercanía y ubicación de clientes, también sin señal. El orden se refleja en "Ruta". Reglas, límites y privacidad en [`docs/RECORRIDO.md`](docs/RECORRIDO.md).

## Reportes, exportación y comprobantes (etapa 7)

- `/reportes` (administrador y supervisor): recaudo, efectividad, resultado estimado, cartera en riesgo, saldo por días de atraso y comparación por ruta. Exportación a Excel, CSV y PDF.
- Comprobante de pago por WhatsApp o PDF desde el cobro, "Cobros" y la ficha del cliente, también sin señal. Estado de cuenta y paz y salvo en PDF desde la ficha, con conexión.

Definiciones, permisos y formatos en [`docs/REPORTES.md`](docs/REPORTES.md).

## Requisitos

Node 22 (ver `.nvmrc`) y npm.

## Comandos

```bash
npm install          # instala todo el monorepo
npm run dev -w @kuadra/web   # servidor de desarrollo (incluye /disenio)
npm run check        # lint + tipos + pruebas + build en todos los workspaces
npm run e2e          # pruebas de extremo a extremo (requiere build previo y Playwright con Chromium)
npm run icons -w @kuadra/web # regenera los iconos PNG desde flower.svg
npm run capturas -w @kuadra/web # capturas en docs/capturas
```

`npm run e2e` usa el Chromium en `/opt/pw-browsers/chromium`; cambia la ruta con `CHROMIUM_PATH`.

## Reglas

El dinero siempre es entero (pesos COP), nunca flotante. Sin analítica ni scripts externos. Ver `CLAUDE.md`.
