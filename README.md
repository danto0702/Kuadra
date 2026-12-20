# Kuadra de PascalIA

Kuadra es un SaaS de seguimiento a cobranzas (créditos y ventas a crédito) para cobradores y organizaciones. Es una PWA que funciona primero en el celular (Android e iOS) y también en computador, pensada para trabajar sin conexión.

Estado: **etapa 0** (monorepo, PWA base, sistema de diseño y shell). La pantalla de Ruta usa datos de demostración ficticios; el cobro real llega en la etapa 3. Plan completo en [`docs/PLAN.md`](docs/PLAN.md) y diseño en [`docs/DISENO.md`](docs/DISENO.md).

## Estructura

- `apps/web`: PWA React 19 + TypeScript + Vite (app del cobrador y panel administrativo).
- `packages/dominio` (`@kuadra/dominio`): lógica pura compartida (dinero en pesos enteros, UUID v7).
- `supabase/`: migraciones y políticas (llegan en la etapa 1).
- `docs/`: plan, diseño, especificación y capturas.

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
