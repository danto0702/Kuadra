# Supabase

Migraciones SQL, políticas RLS y funciones de base de datos de Kuadra de PascalIA.

Estado: **etapas 1, 2B y 3A** (migraciones hasta la 20261220000540 desplegadas; la 600 y las Edge Functions son la etapa 3A; la `20261222000700` es la etapa 4, pendiente de aplicar junto con la nueva versión de `kuadra-acceso`; ver `docs/PLAN.md`). La `20261222000900` es la etapa 6 (mapa y orden de ruta), también pendiente de aplicar. La `20261222001000` es la etapa 7 (indicadores, exportación y estado de cuenta), también pendiente de aplicar. La `20261222001100` es la etapa 8 (planes, suscripciones y plataforma; ver `docs/SUSCRIPCIONES.md`), pendiente de aplicar. Las migraciones desplegadas no se editan: todo cambio va en migraciones nuevas.

## Convenciones

- Todo vive en el schema dedicado **`kuadra`**. Las migraciones no crean ni modifican nada en `public`, `auth` ni otros schemas; solo referencian `auth.users` (FK de `perfiles` y `plataforma_admins`) y leen `auth.uid()`. No hay `DROP` de objetos ajenos a `kuadra`.
- El proyecto Supabase puede ser compartido con otros productos: por eso no se usan extensiones fuera de lo disponible (sin `citext` ni `postgis`). Los UUID de respaldo salen de `gen_random_uuid()` (incluido en el núcleo de PostgreSQL 13+). Los IDs reales se generan en el cliente (UUID v7); las inserciones del cliente usan `ON CONFLICT (id) DO NOTHING`.
- Dinero siempre en `bigint` (pesos). Coordenadas en `double precision`. Tasas en puntos básicos enteros.
- Migraciones idempotentes (`if not exists`, `create or replace`, `drop ... if exists` solo de objetos de `kuadra`). Compatibles con PostgreSQL 16 y 17.

## Migraciones (en orden)

| Archivo                                        | Contenido                                                                                                                                                                                                                                      |
| ---------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `20261220000100_kuadra_base.sql`               | Schema, enums, tablas, FKs compuestas `(org_id, id)`, índices, índice único anti-duplicados de referencias, vista `saldos_cuota`.                                                                                                              |
| `20261220000200_kuadra_seguridad.sql`          | Helpers `SECURITY DEFINER`, RLS (`ENABLE` + `FORCE`) y políticas por rol, grants, funciones `anular_pago`, `verificar_pago`, `cerrar_sesion_caja`, `resolver_gasto`, `revocar_soporte`.                                                        |
| `20261220000300_kuadra_inmutabilidad.sql`      | Triggers: sin `DELETE`/`TRUNCATE`, sesión cerrada congelada, columnas inmutables, transiciones de estado, `synced_at` fijado por el servidor, tope de gasto.                                                                                   |
| `20261220000400_kuadra_auditoria.sql`          | Cadena de hashes por organización, triggers de registro, `verificar_cadena_auditoria(org)`.                                                                                                                                                    |
| `20261220000500_kuadra_enum_compensacion.sql`  | Agrega `compensacion` a `metodo_pago` (en su propia migración: un valor nuevo de enum no se usa en la misma transacción).                                                                                                                      |
| `20261220000510_kuadra_pagos_compensacion.sql` | CHECK de `pagos` que aceptan `compensacion` (origen `oficina`, `no_aplica`, sin cuenta, sesión ni referencia), política `pagos_ins` que impide insertarla por la API, y trigger que impide anularla.                                           |
| `20261220000520_kuadra_asignacion.sql`         | Asignación FIFO autoritativa (`asignar_pago`, trigger `zzz_pagos_asignar`), `reaplicar_sobrantes`, estado `pagado`/`activo`, registro `pagos_asignados`, vista `pagos_saldo_a_favor`, índices.                                                 |
| `20261220000530_kuadra_creditos_funciones.sql` | `crear_credito` y `renovar_credito`.                                                                                                                                                                                                           |
| `20261220000540_kuadra_saldos_credito.sql`     | Vista `saldos_credito` (saldo, mora y aging).                                                                                                                                                                                                  |
| `20261220000600_kuadra_acceso_y_ruta.sql`      | Etapa 3A: `crear_organizacion`, `mis_contextos`, `descargar_ruta`, tabla `intentos_acceso`, `acceso_preparar` y `acceso_registrar`; columnas `organizaciones.creada_por`, `perfiles.bloqueos_consecutivos` y `perfiles.sesiones_revocadas_en`. |
| `20261222001100_kuadra_suscripciones.sql`      | Etapa 8: planes, suscripciones, pagos, solo lectura (`KU402`), límite de rutas (`KU403`), plataforma, solicitudes y activación.                                                                                                                |
| `20261222001200_kuadra_varios_creditos.sql`    | Varios créditos por cliente: misma referencia entre las partes de un cobro, `grupo_pago_id` en oficina y bandeja por grupo.                                                                                                                    |
| `20261222001300_kuadra_pagos_en_linea.sql`     | Pago en línea con Wompi: intentos, confirmación única y lista por revisar.                                                                                                                                                                     |
| `20261223001400_kuadra_soporte.sql`            | Acceso temporal de soporte: autorizar, ingreso registrado y consulta de solo lectura (`soporte_ver`).                                                                                                                                          |

`20261224001500_kuadra_sesion_revocada.sql`: `sesion_revocada`, para que un teléfono con la sesión muerta sepa si debe borrar; da `USAGE` del schema a `anon` sin exponer nada más. Pruebas en `tests/kuadra_test_sesion.sql` (base `kuadra_test10`). Pendiente de aplicar.

`20261222000700_kuadra_verificacion.sql` (etapa 4): bandeja de verificación, `registrar_pago_oficina`, `novedades_ruta`, `descargar_ruta` ampliada, bucket `kuadra-comprobantes` y sus dos políticas en `storage.objects`. Contrato en `docs/CONTRATO_API.md`; pruebas en `tests/kuadra_test_etapa4.sql` (base `kuadra_test4`).

`20261222001000_kuadra_reportes.sql` (etapa 7): `reporte_indicadores`, `exportar_datos`, `estado_cuenta` y sus índices. Definiciones en `docs/REPORTES.md`, contrato en `docs/CONTRATO_API.md`; pruebas en `tests/kuadra_test_etapa7.sql` (base `kuadra_test7`).

## Modelo

- **Organizacional**: `organizaciones` (moneda `COP`, país `CO`, zona `America/Bogota` por defecto; `config` jsonb, p. ej. `ventana_anulacion_min`), `perfiles` (= `auth.users.id`; `usuario` único global en minúsculas, `pin_intentos_fallidos`, `bloqueado_hasta`), `membresias` (una persona puede estar en varias organizaciones con roles distintos), `plataforma_admins`, `concesiones_soporte`, `rutas`, `ruta_supervisores`, `clientes`, `referencias_cliente`, `novedades_cliente`.
- **Contractual**: `plantillas_credito` (condiciones 100 % configurables: modalidad, frecuencia, `cada_k_dias`, cuotas, tasa en pb, gracia, mora, excluir domingos/festivos), `creditos` (snapshot `condiciones` jsonb + columnas clave), `cuotas`.
- **Libro mayor**: `pagos` (efectivo/digital, cuenta destino, verificación, anulación), `asignaciones_pago` (puente pago-cuota; solo se marca la reversión). Vista `saldos_cuota` (`security_invoker`): `valor`, `pagado`, `saldo`, `estado` (`pendiente`/`parcial`/`pagada`) derivados de asignaciones no revertidas de pagos no anulados ni rechazados.
- **Caja y auditoría**: `sesiones_caja`, `gastos`, `movimientos_caja`, `auditoria`.
- Todas las tablas llevan `org_id` y las referencias entre tablas usan FKs compuestas `(org_id, id)`, por lo que es imposible mezclar filas de organizaciones distintas (ni siquiera con `service_role`).

## Acceso de soporte (`20261223001400`)

El administrador de la empresa autoriza un acceso temporal (`autorizar_soporte`: 1, 3 o 7 días, con motivo) y lo quita con `revocar_soporte`. La plataforma entra con `soporte_entrar`, que anota cada ingreso en la auditoría de la empresa y en `plataforma_eventos`; el ingreso vale una hora. `soporte_activo` exige ese ingreso. La única puerta a los datos es `soporte_ver`, de solo lectura y sin documento, teléfonos, dirección, coordenadas, referencias ni fotos: las políticas RLS no abren ninguna tabla al soporte. Formas en `docs/CONTRATO_API.md`; pruebas en `tests/kuadra_test_soporte.sql` (base `kuadra_test9`). Aplicada.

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

## Reportes, exportación y estado de cuenta (etapa 7)

- `kuadra.reporte_indicadores(org, desde, hasta, ruta)`, `kuadra.exportar_datos(p jsonb)` y `kuadra.estado_cuenta(cliente)` son `SECURITY DEFINER` (saltan RLS): cada consulta filtra por `org_id` y por las rutas visibles. `EXECUTE` solo para `authenticated`.
- Internas, sin `EXECUTE` para la API: `reporte_rutas(org, ruta)` (rutas sobre las que puede reportar quien llama; `42501` si no puede) y `reporte_saldos(...)` (saldos, mora y capital pendiente en bloque, mismas reglas que `saldos_credito`).
- Las tres públicas fijan `jit = off`: el costo estimado dispara la compilación JIT, que añadía unos 500 ms a consultas de milisegundos.
- `exportar_datos` es `volatile`: con `cursor` null inserta en `auditoria` una fila `exportar` (tabla `exportacion`; datos: conjunto, rango, ruta y rol, sin datos personales). El cursor lleva el id de esa fila y solo sirve a la misma persona, con la misma organización, conjunto y filtros, durante 24 horas: no se puede fabricar uno para exportar sin dejar rastro.
- Índices nuevos: `pagos_compensacion_idx`, `creditos_export_idx`, `clientes_export_idx`.

Rendimiento medido en PostgreSQL 16 local con 3.000 créditos, 90.000 cuotas y 40.000 pagos (no forma parte de la suite): indicadores de 30 o 366 días, unos 0,3–0,4 s (supervisor con 3 de 10 rutas, 0,1 s); estado de cuenta, menos de 10 ms; la página más lenta de una exportación de 2.000 filas, 0,35 s (cierres).

## Acceso, contextos y descarga de ruta (etapa 3A)

Contrato con la app: `docs/CONTRATO_API.md`.

- `kuadra.crear_organizacion(p_nombre, p_usuario, p_nombre_persona) returns uuid` (`SECURITY DEFINER`; desde la etapa 8 solo `service_role`): crea organización, perfil (si no existe; si existe se ignora `p_usuario`) y membresía `admin`, y audita (`crear_organizacion`). Máximo **5 organizaciones creadas por usuario** (`organizaciones.creada_por`, error `54000`).
- `kuadra.mis_contextos() returns jsonb` y `kuadra.descargar_ruta(p_ruta_id) returns jsonb` son `SECURITY INVOKER`: la RLS decide qué ve cada rol. `descargar_ruta` hace una consulta con `jsonb_agg` por colección (clientes, créditos activos con `saldos_credito`, cuotas con saldo de `saldos_cuota`, plantillas activas, pagos de la sesión abierta) y falla con `42501` ("Ruta no disponible") si la ruta no es visible para quien llama. `sesion_abierta` es `null` si no hay sesión abierta.
- `kuadra.intentos_acceso` (`ip_hash`, `usuario_normalizado`, `exito`, `creado_en`): RLS forzada sin políticas, solo `service_role`. No guarda IP en claro ni PIN. No se purga automáticamente; conviene un job de retención (p. ej. 30 días).
- `kuadra.acceso_preparar(p_usuario, p_ip_hash) → (perfil_id, bloqueado_hasta, limitado_ip)`: `limitado_ip` si hay más de 30 fallos de esa IP en 10 minutos. `kuadra.acceso_registrar(p_usuario, p_ip_hash, p_exito)`: registra el intento y actualiza el perfil. 5 fallos seguidos bloquean 15 minutos; cada bloqueo consecutivo duplica la duración (15, 30, 60 min…) hasta 24 h; un éxito reinicia contador y escalada; un intento durante el bloqueo se registra pero no lo extiende. Ambas solo para `service_role`.
- `perfiles.sesiones_revocadas_en` es legible por `authenticated` (la app lo compara para borrar datos locales) y solo lo escribe el servidor.

## Edge Functions (etapa 3A)

Código en `supabase/functions/`. Cada función es autocontenida; la lógica sin APIs de Deno vive en `logica.ts` (inyecta dependencias) y `_compartido/`, y se prueba con `npm run test:funciones` (vitest, sin Deno; forma parte de `npm run check`).

| Función           | `verify_jwt` | Archivos que se despliegan                                                  |
| ----------------- | ------------ | --------------------------------------------------------------------------- |
| `kuadra-acceso`   | `false`      | `index.ts`, `logica.ts`, `../_compartido/{cors,derivar,http,validacion}.ts` |
| `kuadra-usuarios` | `true`       | `index.ts`, `logica.ts`, `../_compartido/{cors,derivar,http,validacion}.ts` |

Los `*.test.ts`, `vitest.config.ts` y `tsconfig.json` no se despliegan. Las rutas relativas `../_compartido/` deben conservarse al desplegar.

### Despliegue

```bash
supabase functions deploy kuadra-acceso --no-verify-jwt --project-ref <ref>
supabase functions deploy kuadra-usuarios --project-ref <ref>
```

Con el editor del panel (que no sigue importaciones relativas) hay que copiar cada archivo de `_compartido/` junto a la función y ajustar las rutas.

### Secretos

| Variable                                                         | Origen                                                                                 | Uso                                                                                                                                                                                                    |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `KUADRA_PIN_PEPPER`                                              | Se define (`supabase secrets set KUADRA_PIN_PEPPER=<aleatorio de 32+ bytes>`)          | Pepper del HMAC de la contraseña y del hash de IP. **No rotar** sin plan: invalida todas las contraseñas derivadas (PIN).                                                                              |
| `KUADRA_ORIGENES`                                                | Se define (lista separada por comas, p. ej. `https://app.kuadra.co,https://localhost`) | Orígenes CORS permitidos. Sin valor: solo `http://localhost:5173` y `http://localhost:4173`. Peticiones sin cabecera `Origin` (apps nativas, servidor) siempre pasan; con un `Origin` no listado, 403. |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | La plataforma                                                                          | Clientes de Supabase.                                                                                                                                                                                  |

### Flujo de acceso

1. La app envía `{usuario, pin}` a `kuadra-acceso`. Se valida el formato (usuario `^[a-z0-9._-]{3,32}$`, PIN de 6 dígitos) y se calcula `ip_hash = SHA-256(ip + KUADRA_PIN_PEPPER)` (`cf-connecting-ip`, luego primera entrada de `x-forwarded-for`).
2. `acceso_preparar` (con `service_role`): IP limitada → 429; perfil bloqueado → 423 con `hasta`.
3. Si el perfil no existe, se hace un intento equivalente contra Auth con un id falso, se registra el fallo y se responde el mismo 401 (`credenciales`).
4. Si existe, contraseña = `base64url(HMAC-SHA256(pepper, perfil_id + ":" + pin))` y `signInWithPassword` con `u-<perfil_id>@usuarios.kuadra.pascalia.lat` mediante un cliente anon. Error de Auth 5xx/red → 503 sin contar fallo.
5. Se registra el resultado (`acceso_registrar`); si ese fallo provoca el bloqueo se responde 423, si no 401. En éxito: `{access_token, refresh_token, expires_at (epoch en segundos), perfil}`. La app refresca después con el cliente normal de Supabase.

`kuadra-usuarios` (JWT del admin, validado además con `auth.getUser`):

- `crear`: exige que quien llama sea admin activo de `org_id`. Si el usuario no existe, crea el usuario de Auth (se crea con correo temporal y luego se fija el correo sintético definitivo porque el correo depende del id que asigna Auth; `email_confirm: true`, `app_metadata {kuadra: true}`), el perfil y la membresía; si un paso falla, deshace los anteriores. Si ya existe (otra organización), solo agrega la membresía sin tocar el PIN. 409 `ya_miembro` si ya pertenece.
- `cambiar_pin`: el admin cambia el PIN de un miembro (no de otro admin ni el suyo: para el propio usa `pin_actual`); la persona cambia el suyo con `{accion, pin_actual, pin}` (la verificación comparte contador de intentos y bloqueo con el acceso). El cambio por admin además reinicia el bloqueo.
- `cerrar_sesiones`: fija `perfiles.sesiones_revocadas_en` y revoca los refresh tokens. **Decisión**: `auth.admin.signOut` exige el JWT del propio usuario y no hay API de servicio por id, y `ban_duration` no borra tokens. Se genera un magic link (`admin.generateLink`, no envía correo), se canjea con `verifyOtp` y se llama `admin.signOut(jwt, 'global')`, que borra todas las sesiones. **Límites**: el access token ya emitido sigue válido hasta que expire (1 h por defecto; reducible en la configuración de Auth); si la revocación en Auth falla se responde 502 `revocacion_parcial` y la marca `sesiones_revocadas_en` queda fijada. El flujo requiere el proveedor de correo de Auth habilitado (ya lo exige `signInWithPassword`).

Errores: `{ "error": "<codigo>", "mensaje": "<texto en español>" }` con códigos `solicitud_invalida` (400), `no_autenticado` (401), `credenciales` (401), `prohibido` (403), `origen_no_permitido` (403), `no_encontrado` (404), `ya_miembro` (409), `bloqueado` (423, con `hasta`), `demasiados_intentos` (429), `interno` (500), `no_disponible`/`revocacion_parcial` (502/503).

## Roles y permisos

| Rol (`rol_miembro`) | Lectura                                                            | Escritura directa                                                                                                        |
| ------------------- | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `admin`             | Toda su organización (incluida auditoría).                         | Rutas, membresías, plantillas, clientes, sesiones de caja, pagos de oficina, movimientos, concesiones de soporte.        |
| `supervisor`        | Solo sus rutas (`ruta_supervisores`).                              | Clientes, pagos, gastos y movimientos de sus rutas; abre sesiones de caja. Verifica pagos, aprueba gastos y cierra caja. |
| `cobrador`          | Solo su ruta (`rutas.cobrador_id = auth.uid()`).                   | `INSERT` en clientes (sin cupo/bloqueo), novedades, pagos propios, gastos propios y movimientos `entrega_parcial`.       |
| `bodeguero`         | Solo `rutas` y su membresía. Sin pagos, cajas ni saldos.           | Ninguna por ahora (inventario llega después).                                                                            |
| SuperAdmin          | `organizaciones`. Datos de una organización solo con `soporte_ver` | Ninguna sobre datos de organizaciones (la concesión de soporte es solo lectura, máximo 7 días, revocable por el admin).  |
| `anon`              | Nada (sin privilegios sobre el schema).                            | Nada.                                                                                                                    |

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

`supabase/tests/correr.sh` crea un cluster PostgreSQL temporal (puerto 54329; define `PGBIN`, `KUADRA_PG_DIR` o `KUADRA_PG_PUERTO` si hace falta), carga `stub_supabase.sql` (roles `anon`/`authenticated`/`service_role`, `auth.users`, `auth.uid()`, `auth.jwt()`), aplica las migraciones **dos veces** (prueba de idempotencia) con un rol propietario sin superusuario, y ejecuta `kuadra_test.sql` (etapa 1, en la base `kuadra_test`, con solo el trigger de asignación automática desactivado porque esas pruebas asignan a mano), `kuadra_test_etapa2.sql` (etapa 2B, base `kuadra_test2`, todos los triggers activos), `kuadra_test_etapa3.sql` (etapa 3A, base `kuadra_test3`) y las de las etapas 4 a 8 (`kuadra_test_etapa4.sql` a `kuadra_test_etapa8.sql`, bases `kuadra_test4` a `kuadra_test8`; la 8 incluye dos carreras con dos sesiones reales). Termina con código distinto de cero si alguna prueba falla. Si corre como root usa el usuario `postgres` para `initdb`. No forma parte de `npm run check` (necesita PostgreSQL instalado).

## Despliegue en Supabase

1. Aplicar las migraciones en orden (`supabase db push` o el editor SQL) con el rol `postgres`.
2. **Agregar el schema `kuadra` a "Exposed schemas"** (Project Settings > Data API) para que PostgREST/supabase-js puedan usarlo (`supabase.schema('kuadra')`). Sin esto la API no ve las tablas ni las funciones RPC.
3. Dar de alta al primer administrador de plataforma (ver abajo). No hay `INSERT` de `authenticated` en `organizaciones` ni en `plataforma_admins`; las empresas se crean con un enlace de activación.

## Etapa 8: planes y plataforma

### Administrador de plataforma (SQL)

La persona necesita una cuenta en Auth con su correo confirmado. En el editor SQL, con el rol `postgres`:

```sql
insert into kuadra.plataforma_admins (user_id)
select id from auth.users where lower(email) = lower('correo@ejemplo.co') and email_confirmed_at is not null
on conflict (user_id) do nothing;
```

Debe devolver `INSERT 0 1`. Para quitarlo: `delete from kuadra.plataforma_admins where user_id = '<id>';` (si tiene concesiones de soporte, la llave foránea lo impide).

### Función `kuadra-registro`

Usa los mismos secretos que las demás (`KUADRA_PIN_PEPPER` para el hash de IP, `KUADRA_ORIGENES` para CORS). Sin JWT en la puerta: valida ella misma el de las acciones de plataforma.

```bash
supabase functions deploy kuadra-registro --no-verify-jwt
```

Volver a desplegar también `kuadra-usuarios` (responde 402 en solo lectura; usa `org_solo_lectura`, de la misma migración).

Archivos: `kuadra-registro/{index.ts,logica.ts}` y `_compartido/{cors,derivar,http,validacion}.ts`. Aplicar antes la migración `20261222001100`.

### Función `kuadra-pagos`

```bash
supabase functions deploy kuadra-pagos --no-verify-jwt
```

Archivos: `kuadra-pagos/{index.ts,logica.ts}` y `_compartido/{cors,http,validacion}.ts`. Aplicar antes la migración `20261222001300`.

Secretos: `KUADRA_WOMPI_PUBLICA`, `KUADRA_WOMPI_INTEGRIDAD` y `KUADRA_WOMPI_EVENTOS`, los tres del mismo ambiente (prueba o producción). Sin ellos el pago en línea no aparece.

URL de eventos en Wompi: `https://<proyecto>.supabase.co/functions/v1/kuadra-pagos/eventos`. El proyecto ya tiene `wompi-webhook`, de otro producto: antes de cambiar la URL de una cuenta de Wompi compartida, comprobar que no la use. Reemplazarla dejaría a ese producto sin avisos.

Al desplegar la migración, las empresas que ya existen empiezan una prueba de 14 días ese día. Después, completar en el panel las instrucciones de pago y el contacto.
