# Kuadra — Plan maestro

Producto: **Kuadra de PascalIA**, SaaS multi-empresa de seguimiento a cobranzas. Base: `docs/ESPECIFICACION.md`, con los ajustes de este documento.

## Decisiones tomadas con el dueño del producto (2026-12-20)

| Tema | Decisión |
|---|---|
| Modelo | SaaS para muchas empresas y personas independientes. |
| Operación | Créditos/financiamiento directo (prioridad) y ventas de mercancía a crédito (después). |
| Condiciones | Tasas, frecuencias, modalidades, mora y gracia 100 % configurables por cada organización. |
| Usura | Responsabilidad del cliente que configura. Kuadra lo deja explícito en términos de uso y muestra aviso informativo al configurar tasas (sin bloquear). |
| País | Colombia y COP al inicio; el modelo guarda `currency` y `country` para crecer. |
| Backend | Supabase (Postgres + RLS + Auth + Storage + Edge Functions). Railway solo si un servicio lo exige (p. ej. OSRM). |
| Dispositivos | Cualquier dispositivo: móvil primero (Android e iOS vía PWA), optimizado también para PC. Presupuesto de rendimiento pensado para gama baja. |
| Impresión térmica | Fuera del MVP; después, solo Android (Capacitor). |
| WhatsApp | MVP: enlace `wa.me` manual. WhatsApp Business API = servicio adicional configurable (de pago). |
| Marca | Kuadra de PascalIA, identidad PascalIA (ver `docs/DISENO.md`). |

## Ajustes a la especificación

1. **Saldos derivados del libro mayor** (`payment_allocations`), no campos mutables.
2. **Asignación FIFO definitiva en el servidor** (función SQL transaccional y determinista). El dispositivo muestra un saldo provisional calculado con el mismo algoritmo (paquete compartido `@kuadra/dominio`).
3. **UUID v7** generados en cliente (ordenables) en lugar de v4.
4. **Dinero en enteros** (`bigint`, pesos). Redondeo de cuotas explícito y la diferencia se asigna a la última cuota.
5. **Ventana de anulación** medida con hora del servidor al sincronizar + reloj monotónico local; un reloj alterado no amplía la ventana.
6. **Anti-duplicados**: índice único por organización sobre (referencia normalizada, banco); además hash perceptual del comprobante como alerta.
7. **Seguridad**: no se promete "extremo a extremo"; TLS 1.3 + cifrado en reposo + sesión local y base local de la ruta cifradas con llaves que solo se obtienen con el PIN o la biometría (límites en `docs/SEGURIDAD_LOCAL.md`); borrado remoto de datos locales; `audit_logs` encadenado por hash; acceso de soporte del SuperAdmin por concesión temporal auditada.
8. **Habeas Data**: consentimiento del cliente final registrado en su ficha (fecha, canal, versión de política). "Lista negra" solo interna a la organización y con motivo.
9. **MVP más pequeño**: mapa con orden manual + vecino más cercano + 2-opt en el cliente; trazado vial y geocercas pasan a Fase 2.
10. **Añadidos**: traspaso de ruta entre cobradores, bloqueo de jornada por dispositivo, modo demostración con datos ficticios marcados.

## Arquitectura

- Monorepo npm workspaces:
  - `apps/web` — PWA React + TypeScript + Vite (app del cobrador y panel administrativo, responsive).
  - `packages/dominio` — lógica pura compartida (cuotas, FIFO, caja, KPIs), con pruebas de propiedades.
  - `supabase/` — migraciones SQL, políticas RLS, funciones.
- Offline: IndexedDB (Dexie) + cola de mutaciones (outbox) idempotente; sincronización en dos fases (JSON primero, imágenes WebP ≤150 KB después).
- Mapas: MapLibre + OSM.

## Etapas

| # | Etapa | Criterio de aceptación | Estado |
|---|---|---|---|
| 0 | Monorepo, CI, PWA base, sistema de diseño y shell responsive | `npm run check` verde; PWA instalable; contraste AA; objetivos táctiles ≥48 px | Hecha |
| 1 | Esquema Supabase, RLS multi-empresa, auditoría encadenada, prohibición de DELETE | Pruebas: una organización no lee datos de otra; DELETE financiero falla | Hecha: desplegada en el proyecto de CuentaFacil, schema `kuadra` (`npm run test:db`) |
| 2 | Motor de créditos (`@kuadra/dominio`): frecuencias, festivos CO, modalidades, FIFO, renovaciones | >1.000 casos de propiedades sin descuadre de un peso | Hecha: motor TS (`docs/MOTOR.md`) + funciones de servidor desplegadas |
| 3 | App del cobrador offline: ruta, cobro en ≤3 toques, mixto, gastos, novedades | Jornada en modo avión sincroniza sin duplicados | Hecha: probada contra el servidor real (acceso con PIN, bloqueo, permisos, ruta, cobro offline sincronizado, anulación, referencia duplicada, cierre de sesiones) |
| 4 | Bandeja de verificación (triage) y reversión | 30 comprobantes en <1 min con teclado | Hecha: desplegada y probada contra el servidor real (bandeja, alertas, fotos en Storage, rechazo que restaura el saldo, pagos de oficina, entrada con correo) |
| 5 | Cierre de caja, arqueo ciego, congelamiento | Ítems de caja del checklist verificados | Hecha: desplegada y probada contra el servidor real (apertura, topes de gasto, entregas, precierre, arqueo ciego, cierre con faltante, reintegro tras el cierre) |
| 6 | Mapa y orden de ruta | Reordenar en mapa actualiza la lista | Hecha: desplegada y probada contra el servidor real (orden compartido, permisos, ubicación de clientes) y con el mapa real de OpenFreeMap (`docs/RECORRIDO.md`) |
| 7 | KPIs, exportación Excel/CSV/PDF, comprobantes WhatsApp/PDF | Exportación completa de cartera | Hecha: desplegada y probada contra el servidor real (indicadores con cifras calculadas a mano, permisos por rol, exportación paginada, estado de cuenta y paz y salvo) (`docs/REPORTES.md`) |
| 8 | SaaS: planes, suscripciones, plataforma, servicios adicionales, configuración de la empresa y páginas legales | Alta de organización de punta a punta | En curso (`docs/SUSCRIPCIONES.md`). Incluye el acceso temporal de soporte, de solo lectura y con registro (migración `20261223001400`, desplegada) |
| + | Asistente de ruta con voz para el cobrador (`docs/VOZ.md`): visitas y tiempo, registrar por voz o escribiendo y recibo rápido | Ningún registro sin toque en «Confirmar»; frases peligrosas sin cobro | Hecho; falta probarlo en teléfonos reales |
