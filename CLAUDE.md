# Kuadra de PascalIA

SaaS de seguimiento a cobranzas (créditos y ventas a crédito), offline-first, multi-empresa.

- Plan maestro y decisiones: `docs/PLAN.md`. Diseño: `docs/DISENO.md`. Especificación original: `docs/ESPECIFICACION.md`.
- Flujo con /orquestar: Opus planea y revisa, `escritor` (Sonnet) escribe código, `Explore` (Haiku) lee.
- Dinero siempre en enteros (pesos COP), nunca flotantes. Ningún `DELETE` sobre tablas financieras.
- Antes de commit: `npm run check` (lint, tipos, pruebas, build) debe pasar.
- Cumplimiento PascalIA: `<html lang="es-CO">`, `alt` en imágenes, contraste AA, foco visible, analítica solo tras consentimiento, textos sin cifras ni testimonios inventados.
