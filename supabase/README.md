# Supabase

Migraciones SQL, políticas RLS y funciones de base de datos de Kuadra de PascalIA.

Estado: **etapas 1 y 2B** (migraciones 1-4 desplegadas; 5-9 son el motor de créditos en servidor; ver `docs/PLAN.md`). Las migraciones desplegadas no se editan: todo cambio va en migraciones nuevas.

## Convenciones

- Todo vive en el schema dedicado **`kuadra`**. Las migraciones no crean ni modifican nada en `public`, `auth` ni otros schemas; solo referencian `auth.users` (FK de `perfiles` y `plataforma_admins`) y leen `auth.uid()`. No hay `DROP` de objetos ajenos a `kuadra`.
- El proyecto Supabase puede ser compartido con otros productos: por eso no se usan extensiones fuera de lo disponible (sin `citext` ni `postgis`). Los UUID de respaldo salen de `gen_random_uuid()` (incluido en el núcleo de PostgreSQL 13+). Los IDs reales se generan en el cliente (UUID v7); las inserciones del cliente usan `ON CONFLICT (id) DO NOTHING`.
- Dinero siempre en `bigint` (pesos). Coordenadas en `double precision`. Tasas en puntos básicos enteros.
- Migraciones idempotentes (`if not exists`, `create or replace`, `drop ... if exists` solo de objetos de `kuadra`). Compatibles con PostgreSQL 16 y 17.

## Migraciones (en orden)

| Archivo                                        | Contenido                                                                                                                                                                                            |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261220000100_kuadra_base.sql`               | Schema, enums, tablas, FKs compuestas `(org_id, id)`, índices, índice único anti-duplicados de referencias, vista `saldos_cuota`.                                                                    |
| `20261220000200_kuadra_seguridad.sql`          | Helpers `SECURITY DEFINER`, RLS (`ENABLE` + `FORCE`) y políticas por rol, grants, funciones `anular_pago`, `verificar_pago`, `cerrar_sesion_caja`, `resolver_gasto`, `revocar_soporte`.              |
| `20261220000300_kuadra_inmutabilidad.sql`      | Triggers: sin `DELETE`/`TRUNCATE`, sesión cerrada congelada, columnas inmutables, transiciones de estado, `synced_at` fijado por el servidor, tope de gasto.                                         |
| `20261220000400_kuadra_auditoria.sql`          | Cadena de hashes por organización, triggers de registro, `verificar_cadena_auditoria(org)`.                                                                                                          |
| `20261220000500_kuadra_enum_compensacion.sql`  | Agrega `compensacion` a `metodo_pago` (en su propia migración: un valor nuevo de enum no se usa en la misma transacción).                                                                            |
| `20261220000510_kuadra_pagos_compensacion.sql` | CHECK de `pagos` que aceptan `compensacion` (origen `oficina`, `no_aplica`, sin cuenta, sesión ni referencia), política `pagos_ins` que impide insertarla por la API, y trigger que impide anularla. |
| `20261220000520_kuadra_asignacion.sql`         | Asignación FIFO autoritativa (`asignar_pago`, trigger `zzz_pagos_asignar`), `reaplicar_sobrantes`, estado `pagado`/`activo`, registro `pagos_asignados`, vista `pagos_saldo_a_favor`, índices.       |
| `20261220000530_kuadra_creditos_funciones.sql` | `crear_credito` y `renovar_credito`.                                                                                                                                                                 |
| `20261220000540_kuadra_saldos_credito.sql`     | Vista `saldos_credito` (saldo, mora y aging).                                                                                                                                                        |

## Modelo

- **Organizacional**: `organizaciones` (moneda `COP`, país `CO`, zona `America/Bogota` por defecto; `config` jsonb, p. ej. `ventana_anulacion_min`), `perfiles` (= `auth.users.id`; `usuario` único global en minúsculas, `pin_intentos_fallidos`, `bloqueado_hasta`), `membresias` (una persona puede estar en varias organizaciones con roles distintos), `plataforma_admins`, `concesiones_soporte`, `rutas`, `ruta_supervisores`, `clientes`, `referencias_cliente`, `novedades_cliente`.
- **Contractual**: `plantillas_credito` (condiciones 100 % configurables: modalidad, frecuencia, `cada_k_dias`, cuotas, tasa en pb, gracia, mora, excluir domingos/festivos), `creditos` (snapshot `condiciones` jsonb + columnas clave), `cuotas`.
- **Libro mayor**: `pagos` (efectivo/digital, cuenta destino, verificación, anulación), `asignaciones_pago` (puente pago-cuota; solo se marca la reversión). Vista `saldos_cuota` (`security_invoker`): `valor`, `pagado`, `saldo`, `estado` (`pendiente`/`parcial`/`pagada`) derivados de asignaciones no revertidas de pagos no anulados ni rechazados.
- **Caja y auditoría**: `sesiones_caja`, `gastos`, `movimientos_caja`, `auditoria`.
- Todas las tablas llevan `org_id` y las referencias entre tablas usan FKs compuestas `(org_id, id)`, por lo que es imposible mezclar filas de organizaciones distintas (ni siquiera con `service_role`).

## Motor de créditos en servidor (etapa 2B)

El plan de cuotas lo calcula el cliente (motor TypeScript, también offline); el servidor **valida invariantes y lo guarda, no recalcula**.

### `kuadra.crear_credito(p jsonb) returns uuid` (`SECURITY DEFINER`, `authenticated`)

```json
{
  "id": "uuid generado en el cliente (idempotencia)",
  "org_id": "uuid",
  "cliente_id": "uuid",
  "ruta_id": "uuid (debe ser la ruta del cliente)",
  "plantilla_id": "uuid | null",
  "condiciones": {
    "modalidad": "tasa_fija_capital",
    "frecuencia": "semanal",
    "cada_k_dias": null,
    "tasa_bp": 2000,
    "dias_gracia": 0,
    "mora_activa": false,
    "mora_tasa_bp": null,
    "excluir_domingos": true,
    "excluir_festivos": false,
    "redondear_a": 100
  },
  "capital": 100000,
  "interes_total": 20000,
  "fecha_inicio": "2026-12-21",
  "cuotas": [
    { "numero": 1, "vencimiento": "2026-12-28", "valor": 60000 },
    { "numero": 2, "vencimiento": "2027-01-04", "valor": 60000 }
  ],
  "refinanciado_desde_id": null,
  "desembolso": { "sesion_caja_id": "uuid", "metodo": "efectivo" }
}
```

- `desembolso.metodo`: `efectivo` | `transferencia` | `ninguno` (por defecto). Solo `efectivo` crea un `movimientos_caja` tipo `desembolso_credito` (monto = capital, o capital menos el saldo descontado en una renovación; sin movimiento si el efectivo entregado es 0). Exige `sesion_caja_id` de la misma ruta y que acepte registros (abierta; en precierre solo admin/supervisor).
- **Quién puede**: `admin`/`supervisor` con la ruta visible, o el `cobrador` de esa ruta si `organizaciones.config->>'cobrador_crea_creditos' = 'true'`. El cobrador además: `capital <= membresias.tope_credito` (si no es nulo) y `cupo = 0 o capital <= cupo` (cupo 0 = sin cupo definido, sin límite; admin y supervisor no tienen este límite). Cliente bloqueado: error para todos salvo `admin`.
- **Validaciones del plan**: `num_cuotas = len(cuotas)`, números `1..n` consecutivos y sin repetir, vencimientos estrictamente crecientes y posteriores a `fecha_inicio`, valores `> 0`, suma de cuotas `= capital + interes_total`. Dinero siempre entero (un decimal falla). `condiciones` exige `modalidad` y `frecuencia` válidas.
- **Idempotencia**: el mismo `id` con los mismos datos devuelve el existente (también si el cliente se bloqueó después, para que el reintento offline no falle); con datos distintos falla con `23505`. No se compara `desembolso` en el reintento.
- Errores de permisos: `42501`; datos inválidos: `22023`/`22P02`; estado inválido: `55000`.

### `kuadra.renovar_credito(p jsonb) returns uuid`

Igual que `crear_credito` con `refinanciado_desde_id` obligatorio. Requiere el crédito anterior `activo`, de la misma organización y cliente. En una sola transacción: crea el nuevo, inserta un pago `compensacion` por el saldo pendiente del anterior (origen `oficina`, `no_aplica`, sin cuenta, sesión ni referencia; el cierre de caja no lo cuenta), pasa el anterior a `refinanciado` y registra el desembolso en efectivo = `capital − saldo descontado` (error si es negativo). Un pago de compensación no se puede anular ni insertar por la API.

### Asignación FIFO

Un `AFTER INSERT` en `pagos` llama a `kuadra.asignar_pago(pago_id)`: bloquea las cuotas del crédito (`FOR UPDATE`, orden `vencimiento, numero`) y, para cada cuota con saldo > 0 en ese orden, asigna `min(saldo, restante)`. Saldo de cuota = `valor − asignaciones no revertidas de pagos no anulados ni rechazados`. Un pago digital `por_verificar` ya se asigna (igual que `saldos_cuota`).

- **Sobrante** (crédito ya pagado o sobrepago por sincronización concurrente): el pago **no se rechaza**; queda sin asignar y se audita `saldo_a_favor`. Vista `kuadra.pagos_saldo_a_favor` (`pago_id`, `monto`, `asignado`, `sobrante > 0`).
- Al anular o rechazar un pago, un trigger llama a `reaplicar_sobrantes_interno`: asigna los sobrantes de los pagos posteriores del mismo crédito en orden `(synced_at, id)` (auditoría `reaplicar_sobrante`). No se reasignan otros pagos ya asignados. `kuadra.reaplicar_sobrantes(credito_id)` es la versión pública (solo admin/supervisor de la ruta o servicio).
- Solo se consideran los pagos registrados en `kuadra.pagos_asignados` (los procesados por el motor); un pago anterior a la etapa 2B que se asignó a mano no se toca.
- **Estado**: tras cada asignación o reversión, saldo 0 pasa `activo → pagado` (auditoría `paz_y_salvo`) y si vuelve a haber saldo, `pagado → activo` (`reactivar_credito`). No toca `refinanciado`, `castigado` ni `anulado`.

### `kuadra.saldos_credito` (vista `security_invoker`)

`credito_id`, `org_id`, `cliente_id`, `ruta_id`, `estado`, `total`, `pagado`, `saldo`, `cuotas_pagadas`, `cuotas_pendientes`, `proxima_cuota_vencimiento`, `proxima_cuota_saldo`, `dias_mora` (días desde el vencimiento de la cuota con saldo más antigua, menos `condiciones->>'dias_gracia'`, mínimo 0, con la fecha de hoy en la zona horaria de la organización) y `rango_aging` (`al_dia`, `1_7`, `8_15`, `16_30`, `mas_30`).

### Permisos

`EXECUTE` para `authenticated`: `crear_credito`, `renovar_credito`, `reaplicar_sobrantes`. Internas (revocadas de `public`/`anon`/`authenticated`): `asignar_pago`, `crear_credito_interno`, `credito_coincide`, `reaplicar_sobrantes_interno`, `recalcular_estado_credito` y las funciones de trigger. Vistas con `SELECT` para `authenticated` (la RLS de las tablas base filtra por ruta).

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

- `authenticated` **no** tiene `UPDATE` ni `DELETE` sobre tablas financieras ni `auditoria`; los cambios de estado pasan por funciones `SECURITY DEFINER` que validan rol y organización y escriben auditoría. `creditos`, `cuotas` y `asignaciones_pago` tampoco admiten `INSERT` directo: las crea el servidor (`crear_credito`, trigger de asignación).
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

`supabase/tests/correr.sh` crea un cluster PostgreSQL temporal (puerto 54329; define `PGBIN`, `KUADRA_PG_DIR` o `KUADRA_PG_PUERTO` si hace falta), carga `stub_supabase.sql` (roles `anon`/`authenticated`/`service_role`, `auth.users`, `auth.uid()`, `auth.jwt()`), aplica las migraciones **dos veces** (prueba de idempotencia) con un rol propietario sin superusuario, y ejecuta `kuadra_test.sql` (etapa 1, en la base `kuadra_test`, con solo el trigger de asignación automática desactivado porque esas pruebas asignan a mano) y `kuadra_test_etapa2.sql` (etapa 2B, base `kuadra_test2`, todos los triggers activos). Termina con código distinto de cero si alguna prueba falla. Si corre como root usa el usuario `postgres` para `initdb`. No forma parte de `npm run check` (necesita PostgreSQL instalado).

## Despliegue en Supabase

1. Aplicar las migraciones en orden (`supabase db push` o el editor SQL) con el rol `postgres`.
2. **Agregar el schema `kuadra` a "Exposed schemas"** (Project Settings > Data API) para que PostgREST/supabase-js puedan usarlo (`supabase.schema('kuadra')`). Sin esto la API no ve las tablas ni las funciones RPC.
3. Dar de alta al primer SuperAdmin y las organizaciones con `service_role` (no hay `INSERT` de `authenticated` en `organizaciones` ni `plataforma_admins`).
