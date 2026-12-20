# Supabase

Migraciones SQL, políticas RLS y funciones de base de datos de Kuadra de PascalIA.

Estado: **etapa 1 lista para desplegar** (aún no hay proyecto Supabase configurado; ver `docs/PLAN.md`).

## Convenciones

- Todo vive en el schema dedicado **`kuadra`**. Las migraciones no crean ni modifican nada en `public`, `auth` ni otros schemas; solo referencian `auth.users` (FK de `perfiles` y `plataforma_admins`) y leen `auth.uid()`. No hay `DROP` de objetos ajenos a `kuadra`.
- El proyecto Supabase puede ser compartido con otros productos: por eso no se usan extensiones fuera de lo disponible (sin `citext` ni `postgis`). Los UUID de respaldo salen de `gen_random_uuid()` (incluido en el núcleo de PostgreSQL 13+). Los IDs reales se generan en el cliente (UUID v7); las inserciones del cliente usan `ON CONFLICT (id) DO NOTHING`.
- Dinero siempre en `bigint` (pesos). Coordenadas en `double precision`. Tasas en puntos básicos enteros.
- Migraciones idempotentes (`if not exists`, `create or replace`, `drop ... if exists` solo de objetos de `kuadra`). Compatibles con PostgreSQL 16 y 17.

## Migraciones (en orden)

| Archivo                                   | Contenido                                                                                                                                                                               |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261220000100_kuadra_base.sql`          | Schema, enums, tablas, FKs compuestas `(org_id, id)`, índices, índice único anti-duplicados de referencias, vista `saldos_cuota`.                                                       |
| `20261220000200_kuadra_seguridad.sql`     | Helpers `SECURITY DEFINER`, RLS (`ENABLE` + `FORCE`) y políticas por rol, grants, funciones `anular_pago`, `verificar_pago`, `cerrar_sesion_caja`, `resolver_gasto`, `revocar_soporte`. |
| `20261220000300_kuadra_inmutabilidad.sql` | Triggers: sin `DELETE`/`TRUNCATE`, sesión cerrada congelada, columnas inmutables, transiciones de estado, `synced_at` fijado por el servidor, tope de gasto.                            |
| `20261220000400_kuadra_auditoria.sql`     | Cadena de hashes por organización, triggers de registro, `verificar_cadena_auditoria(org)`.                                                                                             |

## Modelo

- **Organizacional**: `organizaciones` (moneda `COP`, país `CO`, zona `America/Bogota` por defecto; `config` jsonb, p. ej. `ventana_anulacion_min`), `perfiles` (= `auth.users.id`; `usuario` único global en minúsculas, `pin_intentos_fallidos`, `bloqueado_hasta`), `membresias` (una persona puede estar en varias organizaciones con roles distintos), `plataforma_admins`, `concesiones_soporte`, `rutas`, `ruta_supervisores`, `clientes`, `referencias_cliente`, `novedades_cliente`.
- **Contractual**: `plantillas_credito` (condiciones 100 % configurables: modalidad, frecuencia, `cada_k_dias`, cuotas, tasa en pb, gracia, mora, excluir domingos/festivos), `creditos` (snapshot `condiciones` jsonb + columnas clave), `cuotas`.
- **Libro mayor**: `pagos` (efectivo/digital, cuenta destino, verificación, anulación), `asignaciones_pago` (puente pago-cuota; solo se marca la reversión). Vista `saldos_cuota` (`security_invoker`): `valor`, `pagado`, `saldo`, `estado` (`pendiente`/`parcial`/`pagada`) derivados de asignaciones no revertidas de pagos no anulados ni rechazados.
- **Caja y auditoría**: `sesiones_caja`, `gastos`, `movimientos_caja`, `auditoria`.
- Todas las tablas llevan `org_id` y las referencias entre tablas usan FKs compuestas `(org_id, id)`, por lo que es imposible mezclar filas de organizaciones distintas (ni siquiera con `service_role`).

## Roles y permisos

| Rol (`rol_miembro`) | Lectura                                                        | Escritura directa                                                                                                        |
| ------------------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `admin`             | Toda su organización (incluida auditoría).                     | Rutas, membresías, plantillas, clientes, sesiones de caja, pagos de oficina, movimientos, concesiones de soporte.        |
| `supervisor`        | Solo sus rutas (`ruta_supervisores`).                          | Clientes, pagos, gastos y movimientos de sus rutas; abre sesiones de caja. Verifica pagos, aprueba gastos y cierra caja. |
| `cobrador`          | Solo su ruta (`rutas.cobrador_id = auth.uid()`).               | `INSERT` en clientes (sin cupo/bloqueo), novedades, pagos propios, gastos propios y movimientos `entrega_parcial`.       |
| `bodeguero`         | Solo `rutas` y su membresía. Sin pagos, cajas ni saldos.       | Ninguna por ahora (inventario llega después).                                                                            |
| SuperAdmin          | `organizaciones`. Datos de una organización solo con concesión | Ninguna sobre datos de organizaciones (la concesión de soporte es solo lectura, máximo 30 días, revocable por el admin). |
| `anon`              | Nada (sin privilegios sobre el schema).                        | Nada.                                                                                                                    |

Reglas transversales:

- `authenticated` **no** tiene `UPDATE` ni `DELETE` sobre tablas financieras ni `auditoria`; los cambios de estado pasan por funciones `SECURITY DEFINER` que validan rol y organización y escriben auditoría. `creditos`, `cuotas` y `asignaciones_pago` tampoco admiten `INSERT` directo: las crea el servidor (etapa 2).
- `service_role` (BYPASSRLS) sigue sujeto a los triggers: ningún `DELETE`/`TRUNCATE` sobre pagos, asignaciones, cuotas, créditos, sesiones, gastos, movimientos, concesiones ni auditoría (solo se evita desactivando el trigger de forma explícita; los triggers son `ENABLE ALWAYS`).
- Una sesión de caja `cerrada` no admite `INSERT`/`UPDATE` de pagos, gastos ni movimientos. Única excepción: verificar un pago digital a cuenta del **negocio**, que no cambia el efectivo del cierre.
- `perfiles`: la API no expone `pin_intentos_fallidos` ni `bloqueado_hasta` (grants por columna).
- Con `FORCE ROW LEVEL SECURITY` el propietario también queda sujeto a RLS, por lo que la migración 2 crea la política `dueno_migraciones` para el rol que la ejecuta (en Supabase, `postgres`); así las funciones `SECURITY DEFINER` pueden operar.

## Auditoría encadenada

`kuadra.auditoria` guarda, por organización, filas con `secuencia` contigua y `hash = sha256(hash_anterior || datos canónicos)`. La escritura toma `pg_advisory_xact_lock` por organización (se serializan las escrituras auditadas de una misma organización hasta el commit). `kuadra.verificar_cadena_auditoria(org)` devuelve `true` si secuencia, enlaces y hashes son correctos. Para `clientes` solo se registran columnas no personales (Habeas Data).

## Pruebas

```bash
npm run test:db
```

`supabase/tests/correr.sh` crea un cluster PostgreSQL temporal (puerto 54329; define `PGBIN`, `KUADRA_PG_DIR` o `KUADRA_PG_PUERTO` si hace falta), carga `stub_supabase.sql` (roles `anon`/`authenticated`/`service_role`, `auth.users`, `auth.uid()`, `auth.jwt()`), aplica las migraciones **dos veces** (prueba de idempotencia) con un rol propietario sin superusuario, y ejecuta `kuadra_test.sql`. Termina con código distinto de cero si alguna prueba falla. Si corre como root usa el usuario `postgres` para `initdb`. No forma parte de `npm run check` (necesita PostgreSQL instalado).

## Despliegue en Supabase

1. Aplicar las migraciones en orden (`supabase db push` o el editor SQL) con el rol `postgres`.
2. **Agregar el schema `kuadra` a "Exposed schemas"** (Project Settings > Data API) para que PostgREST/supabase-js puedan usarlo (`supabase.schema('kuadra')`). Sin esto la API no ve las tablas ni las funciones RPC.
3. Dar de alta al primer SuperAdmin y las organizaciones con `service_role` (no hay `INSERT` de `authenticated` en `organizaciones` ni `plataforma_admins`).
