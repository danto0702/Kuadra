# Contrato entre la app y el servidor (etapas 3 y 4)

Proyecto Supabase: `https://dfzoqenxvpqkzkuakmli.supabase.co`, clave publicable `sb_publishable_G5iw4LT4fX6uzHxmOskAjw_nvNqffbe` (pública por diseño; la seguridad la da RLS). Schema de datos: `kuadra` (cliente: `supabase.schema('kuadra')`, o cabeceras `Accept-Profile`/`Content-Profile: kuadra`).

## Acceso con usuario + PIN

- Usuario: `^[a-z0-9._-]{3,32}$`, único global. PIN: exactamente 6 dígitos.
- Cada perfil tiene en Auth un correo sintético `u-<perfil_id>@usuarios.kuadra.pascalia.lat` (dominio sin buzones; nunca se envía correo) y contraseña `base64url(HMAC-SHA256(KUADRA_PIN_PEPPER, perfil_id + ":" + pin))`. El pepper solo vive en las Edge Functions: el PIN solo no sirve contra `/auth/v1/token`.

### `POST /functions/v1/kuadra-acceso`
Entrada `{ "usuario": "jperez", "pin": "123456" }`.
- 200 `{ "access_token", "refresh_token", "expires_at", "perfil": { "id", "usuario", "nombre" } }`
- 401 `{ "error": "credenciales" }` (mismo mensaje si el usuario no existe).
- 423 `{ "error": "bloqueado", "hasta": "<ISO>" }` tras 5 fallos seguidos (bloqueo 15 min; se duplica en cada bloqueo consecutivo, máx. 24 h). Éxito reinicia el contador.
- 403 `{ "error": "cuenta_desactivada", "mensaje": "Tu cuenta está desactivada. Habla con el administrador." }` si Auth responde `user_banned`, o si el PIN es correcto pero no hay ninguna membresía activa en una organización activa (no se entregan tokens).
- 429 si se excede el límite por IP.
La sesión resultante se refresca con el cliente normal de Supabase (`refresh_token`).

### `POST /functions/v1/kuadra-usuarios` (requiere JWT de admin de la org)
- `{ "accion": "crear", "org_id", "usuario", "nombre", "telefono?", "rol": "cobrador|supervisor|bodeguero|admin", "pin" }` → `{ "perfil_id", "existente" }`. Si el usuario ya existe (otra org), solo agrega la membresía (el PIN y el nombre no cambian) y `existente` es `true`; si se creó, `false`. No se devuelve ningún otro dato de la persona.
- `{ "accion": "cambiar_pin", "org_id", "perfil_id", "pin" }` admin de una org donde la persona es miembro; o la propia persona con `{ "accion": "cambiar_pin", "pin_actual", "pin" }`.
- `{ "accion": "cerrar_sesiones", "org_id", "perfil_id" }` → revoca refresh tokens (pérdida o robo del celular).
- Todo cambio de PIN cambia la contraseña en Auth, y Auth cierra **todas** las sesiones de la persona (incluida la que lo pidió). El cambio propio con `pin_actual` errado responde 401 `credenciales` (cuenta para el bloqueo: 423/429); sesión no válida, 401 `no_autenticado`.
- En solo lectura, `crear` responde 402 `{ "error": "suscripcion_vencida", "mensaje" }` sin crear cuentas. Cambiar PIN y cerrar sesiones siguen funcionando.

### RPC `kuadra.sesion_revocada(p_perfil_id uuid, p_inicio timestamptz)` → boolean (migración `20261224001500`)
`true` solo si `perfiles.sesiones_revocadas_en > p_inicio`; `false` si no existe el perfil o falta un parámetro. La puede llamar `anon` (solo cabecera `apikey`, sin JWT): es la única función del schema a su alcance, sin tablas ni vistas. La app la usa cuando su sesión ya no sirve, para decidir si borra (`true`) o conserva y pide reconectar. Mientras no esté aplicada (404), la app conserva.

### RPC `kuadra.crear_organizacion(p_nombre text, p_usuario text, p_nombre_persona text)` → uuid
Desde la etapa 8 **no está disponible para `authenticated`** (solo `service_role` y uso interno). Las empresas se crean activando una solicitud (ver la etapa 8).

### Entrada con correo (dueños y administradores)
`supabase.auth.signInWithPassword` con la clave publicable. Luego la app lee su fila en `kuadra.perfiles` y `mis_contextos()`: usuario suspendido o sin membresías activas → mensaje `cuenta_desactivada`; sin perfil → cuenta sin empresa. Después pide un PIN local de 6 dígitos que solo desbloquea ese dispositivo (no se envía al servidor). No hay registro libre de cuentas: las nuevas salen de un enlace de activación (etapa 8).

## Lectura

### RPC `kuadra.mis_contextos()` → jsonb
`[{ "org_id", "org_nombre", "rol", "config", "rutas": [{ "id", "nombre", "cobrador_id" }], "suscripcion" }]` (`suscripcion`: ver la etapa 8)

### RPC `kuadra.descargar_ruta(p_ruta_id uuid)` → jsonb
```
{ "generado_en": ISO, "ruta": {...}, "org": { id, nombre, config, zona_horaria },
  "sesion_abierta": { id, fecha, estado, base_inicial } | null,
  "clientes": [...columnas de clientes],
  "creditos": [...creditos activos de la ruta + saldo, dias_mora, rango_aging de saldos_credito],
  "cuotas": [...cuotas con saldo > 0 de esos créditos: id, credito_id, numero, vencimiento, valor, pagado, saldo],
  "plantillas": [...plantillas activas],
  "pagos_sesion": [...pagos de la sesión abierta] }
```
Respeta RLS (security invoker). Pensado para ≤1.000 clientes por ruta.

## Escritura (cola offline idempotente)
Inserción directa vía PostgREST en `kuadra.pagos`, `kuadra.gastos`, `kuadra.novedades_cliente`, `kuadra.clientes`, con `id` UUID v7 generado en el dispositivo y `Prefer: resolution=ignore-duplicates,return=minimal` (= `ON CONFLICT (id) DO NOTHING`). Reglas:
- `pagos`: `org_id, credito_id, cliente_id, ruta_id, cobrador_id, sesion_caja_id, metodo ('efectivo'|'digital'), cuenta_destino ('negocio'|'cobrador' solo digital), monto, banco?, referencia?, grupo_pago_id (mismo para las partes de un pago mixto), origen 'campo', client_created_at, dispositivo_id, lat?, lng?`.
- Error 23505 sobre `pagos_referencia_uq` = referencia duplicada → el elemento se marca **rechazado** (no se reintenta) y se avisa al cobrador.
- Errores 4xx distintos de red → rechazado con mensaje; errores de red/5xx → reintento con espera exponencial.
- Anular: RPC `kuadra.anular_pago(p_pago_id, p_motivo)`.
- Créditos: RPC `kuadra.crear_credito(p jsonb)` (si la org lo permite al cobrador).

## Etapa 4: verificación, oficina y comprobantes (migración `20261222000700`)

### RPC `kuadra.bandeja_verificacion(p_org_id uuid, p_limite int = 50, p_despues timestamptz = null)` → jsonb (lista)
Admin o supervisor (solo rutas visibles); otros roles reciben 42501. Pagos digitales `por_verificar` y no anulados, del más antiguo al más nuevo:
```
[{ "pago": { id, monto, banco, referencia, cuenta_destino, grupo_pago_id, client_created_at, synced_at, lat, lng, foto_path },
   "cliente": { id, nombre, apodo }, "cobrador": { id, nombre } | null, "ruta": { id, nombre },
   "cuota_esperada": 10000 | null, "total_pendientes": 37, "alertas": [{ "codigo", "texto" }] }]
```
- Paginación: `p_despues` = `synced_at` del último recibido. Los empates con el último van en la misma página. `total_pendientes` viene repetido en cada elemento.
- `p_limite` entre 1 y 500. `foto_path` solo aparece si el archivo existe en Storage.
- Alertas: `referencia_parecida` (mismos dígitos sin ceros a la izquierda ni separadores, o a un cambio/alta/baja si tiene ≥6 dígitos), `rechazos_previos`, `monto_distinto` (total del cobro frente a lo que se debía en la cuota más antigua que tocó), `cuenta_cobrador`, `lejos` (>500 m), `muchos_digitales` (≥5 del mismo cobrador en ±5 min), `caja_cerrada`, `credito_no_activo`, `sin_foto`.

### RPC `kuadra.verificar_pago(p_pago_id, p_aprobar, p_motivo)` (ya existía)
La app espera 5 s antes de llamarla (con "Deshacer"), porque la transición no se puede revertir. Con la caja cerrada solo admite pagos a la cuenta del negocio.

### RPC `kuadra.registrar_pago_oficina(p jsonb)` → uuid
Admin o supervisor de la ruta. `p = { id, org_id, credito_id, metodo: 'efectivo'|'digital', monto, banco?, referencia? }`. Digital: nace `verificado`, a la cuenta del negocio, `verificado_por` = quien registra. `origen = 'oficina'`, sin cobrador y con `sesion_caja_id = null` (no entra en el arqueo del cobrador). Idempotente por `id`; el monto no puede superar el saldo; referencia repetida → 23505.

### Novedades para el teléfono
- `descargar_ruta` agrega `pagos_oficina` (filas de hoy de la ruta) y `rechazos` (`{ id, cliente_id, credito_id, monto, banco, referencia, motivo, rechazado_en, client_created_at }`, últimos 7 días; el cobrador solo los suyos).
- RPC `kuadra.novedades_ruta(p_ruta_id uuid, p_desde timestamptz = null)` → `{ generado_en, pagos_oficina, rechazos }`: sondeo liviano cada 60 s; si hay algo nuevo, la app vuelve a descargar la ruta.

### Storage: bucket privado `kuadra-comprobantes`
300 KB máximo, `image/webp` o `image/jpeg`. Rutas `<org_id>/pagos/<pago_id>.webp` y `<org_id>/gastos/<gasto_id>.webp` (iOS no codifica WebP: se sube JPEG con la misma ruta y su `Content-Type`).
- Insertar y leer: el cobrador dueño del pago/gasto, o admin/supervisor que vea su ruta. Sin `update` ni `delete`.
- La fila sube primero y la foto después (fase 2, con reintento). El pago lleva `comprobante_path` y el gasto `foto_recibo_path` desde la inserción.
- Lectura con `createSignedUrl` (10 min).
- `organizaciones.config.foto_comprobante_obligatoria = true` obliga la foto en cobros digitales (validación de la app).
- `organizaciones.config.qr_contenido` (texto, máx. 1000): contenido del QR de pago; la app lo vuelve a dibujar (la imagen elegida no se sube). `qr_url` es respaldo si falta. `llaves`: hasta 5 `{ tipo, valor }`. Lo edita solo el administrador en `/configuracion/pagos`; sin QR o llaves, la clave no existe.

## Etapa 5: caja (migración `20261222000800`)

Reglas, ecuación y ejemplos en [`CAJA.md`](CAJA.md). Estados de `sesiones_caja`: `abierta`, `precerrada`, `cerrada`. Los errores de regla usan `P0001` o `55000`; la app no los reintenta.

| RPC (schema `kuadra`) | Quién | Devuelve / efecto |
|---|---|---|
| `abrir_caja(p_ruta_id, p_base = 0, p_fecha = null)` | admin, supervisor | `{sesion_id, ruta_id, fecha, estado, base_inicial, creada}`; idempotente |
| `abrir_cajas_del_dia(p_org_id, p_bases, p_fecha = null)` | admin, supervisor | `p_bases = [{ruta_id, base}]`; todo o nada |
| `registrar_movimiento_caja(p)` | inyección: admin, supervisor; entrega parcial: también el cobrador | `p = {id, sesion_caja_id, tipo, monto, nota?, client_created_at?, dispositivo_id?, lat?, lng?}` → uuid; idempotente por `id`. La del cobrador queda `por_confirmar` |
| `confirmar_entrega(p_movimiento_id, p_recibida, p_motivo)` | admin, supervisor | motivo obligatorio si no se recibió |
| `precerrar_caja(p_sesion_id, p_efectivo_declarado, p_id, p_creado_en = null)` | cobrador de la sesión | `{sesion_id, estado, efectivo_declarado}` y, solo sin arqueo ciego, `esperado` (`diferencia` solo si ya está cerrada); idempotente por `p_id` |
| `resumen_caja(p_sesion_id)` | gestión de la ruta o su cobrador | términos, `esperado`, `declarado`, `contado`, `diferencia`, `pendientes`, `informativos`, `gastos`, `movimientos`. Cobrador con arqueo ciego y caja sin cerrar: solo `sesion`, `oculto`, `declarado` |
| `panel_cajas(p_org_id, p_fecha = null)` | admin, supervisor | todas las rutas del día, con cajas anteriores sin cerrar |
| `cerrar_caja(p_sesion_id, p_efectivo_contado, p_tratamiento, p_nota)` | admin, supervisor | `{sesion_id, esperado, contado, diferencia, tratamiento, cargo_id}` |
| `cerrar_sesion_caja(p_sesion_id, p_efectivo_contado)` | compatibilidad | faltante → `descuento_cobrador`; sobrante → nota automática |
| `resolver_gasto(p_gasto_id, p_aprobar)` | admin, supervisor | ya existía |
| `cuentas_cobradores(p_org_id)` | gestión; el cobrador ve la suya | `[{cobrador_id, nombre, saldo, movimientos}]` |
| `registrar_abono_cobrador(p)` | admin | `p = {id, org_id, cobrador_id, origen, monto, motivo}`, `origen` = `abono_cobrador`, `condonacion` o `cargo_manual`; idempotente |
| `proponer_reintegro(p_pago_id)` | admin, supervisor | `{aplica, reintegro, monto, faltante, justificado, tratamiento}` |
| `verificar_pago(p_pago_id, p_aprobar, p_motivo, p_reintegro = null, p_motivo_sin_reintegro = null)` | admin, supervisor | reemplaza la firma de tres parámetros. Al rechazar con `reintegro > 0` (solo admin): `p_reintegro` = el valor propuesto, o `0` con `p_motivo_sin_reintegro`. Sin confirmación: `22023`; valor distinto: `P0001` |

`descargar_ruta` agrega `sesion_abierta` (también en precierre, sin esperado), `movimientos_sesion`, `gastos_sesion`, `sesion_cerrada` (la de hoy) y `tope_gasto`.

**Pagos tardíos.** En precierre entra lo creado hasta la hora del precierre; después de cerrada no entra nada. Un digital por verificar se puede aprobar o rechazar con la caja cerrada: si era a cuenta del negocio no afecta la caja; si era a cuenta del cobrador, rechazarlo puede reintegrarle lo que puso, sin tocar el arqueo y sin generar cargos (ver `CAJA.md`).

**Cola del teléfono.** `movimientos_caja` y `precierre` se envían por RPC, en orden con pagos y gastos.

## Etapa 6: mapa y orden de ruta (migración `20261222000900`)

Reglas y límites en [`RECORRIDO.md`](RECORRIDO.md).

`kuadra.rutas` suma `plan_visitas` (jsonb) y `plan_actualizado_en`. No se escriben directo; `descargar_ruta` los devuelve dentro de `ruta`.

```
plan_visitas = { "orden": [cliente_id], "base": { "nombre", "lat", "lng" } | null, "circuito": bool,
                 "seleccion": { "fecha": "AAAA-MM-DD", "incluidos": [id], "excluidos": [id] } | null }
```

| RPC (schema `kuadra`) | Quién | Devuelve / efecto |
|---|---|---|
| `guardar_plan_ruta(p)` | admin, supervisor de la ruta, cobrador asignado | `p = {ruta_id, plan, cliente_en}` → `{guardado, plan, plan_actualizado_en}`. Gana el `cliente_en` más reciente (recortado a la hora del servidor); si el guardado es más nuevo devuelve `guardado: false` con el del servidor. Descarta en silencio los ids que no son clientes de esa ruta. Máximo 2.000 ids por lista, sin repetidos; `base.nombre` ≤ 80. |
| `fijar_ubicacion_cliente(p_cliente_id, p_lat, p_lng)` | admin, supervisor; cobrador asignado solo si el cliente no tiene ubicación | idempotente con las mismas coordenadas; cobrador sobre un cliente ya ubicado: `42501` |

**Cola del teléfono.** `plan_ruta` y `ubicacion_cliente` van por RPC, después de todo lo demás. Solo queda pendiente el último plan (y la última ubicación por cliente). Un rechazo no queda como registro rechazado: se descarta y se avisa en la página del mapa. `PGRST202` (función inexistente) se reintenta.

## Etapa 7: indicadores, exportación y estado de cuenta (migración `20261222001000`)

Definiciones, formatos de salida y columnas de cada conjunto en [`REPORTES.md`](REPORTES.md).

| RPC (schema `kuadra`) | Quién | Devuelve / efecto |
|---|---|---|
| `reporte_indicadores(p_org_id, p_desde, p_hasta, p_ruta_id = null)` | admin (toda la organización), supervisor (sus rutas) | `{desde, hasta, hoy, periodo, cartera, serie, rutas}` |
| `exportar_datos(p)` | admin, supervisor (sus rutas) | `p = {org_id, conjunto, desde?, hasta?, ruta_id?, cursor?, limite?}` → `{conjunto, filas, siguiente}`; con `cursor` null deja auditoría |
| `estado_cuenta(p_cliente_id)` | admin; supervisor y cobrador si el cliente es de su ruta | `{org, emitido_en, cliente, creditos}` |

Precisiones:

- **Errores**: `42501` sin permiso, ruta no visible o cliente no disponible; `22023` rango, fecha, conjunto, límite o cursor no válidos.
- **Indicadores**: el periodo y la `serie` terminan en `hoy` aunque `p_hasta` sea posterior (`hasta` devuelve lo pedido); si `p_desde` es futuro, `serie` va vacía y el periodo en cero. `intereses`, `num_pagos`, `efectivo` y `digital` no cuentan las compensaciones. Un supervisor sin rutas recibe ceros y `rutas` vacía.
- **Exportación**: se pide la siguiente página repitiendo los mismos `org_id`, `conjunto`, `desde`, `hasta` y `ruta_id` con `cursor = siguiente`. El cursor es opaco, personal y vale 24 horas; después hay que empezar de nuevo. `limite` puede cambiar entre páginas. `hora` de un pago es `HH:MM` en la zona de la organización. `cartera` y `cuotas` incluyen créditos en cualquier estado.
- **Estado de cuenta**: `pagos` de cada crédito incluye anulados, rechazados (marcados en `estado`) y compensaciones; solo los `vigente` suman y solo ellos generan comprobante. Solo aparecen créditos de rutas visibles para quien consulta.

## Etapa 8: planes, suscripciones y plataforma (migración `20261222001100`)

El contrato (planes, estados, pagos, alta, RPC y función `kuadra-registro`) está en [`SUSCRIPCIONES.md`](SUSCRIPCIONES.md). Aquí van las formas que ese documento no fija.

**Errores.** `KU402` suscripción vencida (la cola se pausa y conserva todo; nunca se marca rechazado). `KU403` límite de rutas. `42501` sin permiso. `22023` dato no válido. `55000` el estado no admite la acción (pago pendiente, pago ya resuelto, no es el último confirmado). `23505` mismo `id` con otros datos o usuario en uso. `P0002` enlace de activación no válido.

`descargar_ruta` y `mis_contextos` agregan `suscripcion`.

**Solo lectura.** Se comprueba por sentencia después de la RLS; un reintento `on conflict do nothing` de algo ya guardado no falla. Además de lo que dice el contrato, se bloquea borrar referencias.

**Fechas.** `solo_lectura_desde = vigente_hasta + 6`. Un periodo pagado termina un mes o un año después de empezar, menos un día; si el mes de destino no tiene ese día, termina el último día del mes (31-ene → 28-feb, y el siguiente es marzo completo).

**Cambio con periodo vigente** (regla en `SUSCRIPCIONES.md`). `calcular_precio` devuelve `{total, base, adicionales, credito, pactado, desde, hasta}`, calculado con las mismas funciones que la confirmación. Si `credito >= base + adicionales`, `reportar_pago_suscripcion` responde `55000` "Escríbenos para hacer este cambio". El crédito queda guardado en el pago y se respeta aunque se confirme días después; si entre reportar y confirmar hubo otro pago, una anulación o un ajuste y el pago es (o pasó a ser) un cambio, confirmar da `55000`: se rechaza y se reporta de nuevo. Un periodo no genera crédito más allá de la vigencia actual ni del inicio de un pago posterior.

**Rutas.** El límite de una suscripción pagada es `rutas_plan + rutas_adicionales`; `rutas_plan` se copia al confirmar el pago y al cambiar de plan con `plataforma_ajustar_suscripcion`. En solo lectura una ruta solo se puede desactivar (`activa` de verdadero a falso, sin nada más en la sentencia).

**Administradores.** Toda empresa conserva al menos un administrador activo: quitar el rol, desactivar o borrar al último responde `55000` "La empresa debe tener al menos un administrador activo" (también para `service_role`).

**Precio pactado.** Aplica solo al plan que tenía la suscripción al pactarlo, hasta la fecha límite inclusive; anual = 10 veces. Requiere valor y fecha; ambos en `null` lo quitan.

| Forma | Campos |
|---|---|
| plan | `codigo, nombre, descripcion, rutas_incluidas, precio_mensual, precio_anual, precio_ruta_adicional, soporte_prioritario, ayuda_inicial, recomendado, activo, orden` (en `registro_planes`, sin `activo`) |
| pago (empresa) | `id, org_id, estado, monto, medio, referencia, plan_codigo, ciclo, rutas_adicionales, reportado_en, resuelto_en, motivo, periodo_desde, periodo_hasta, credito, cambio` |
| pago (plataforma) | los anteriores más `reportado_por, resuelto_por`; `plataforma_pagos` agrega `org_nombre` |
| `ajustes` | `{instrucciones_pago, contacto_whatsapp, contacto_correo}` (cadenas; vacías si no se han fijado) |

| RPC | Devuelve |
|---|---|
| `reportar_pago_suscripcion(p)`, `plataforma_registrar_pago(p)` | uuid del pago (`p.id`). `medio` y `referencia` son obligatorios al reportar |
| `plataforma_resolver_pago`, `solicitar_servicio`, `plataforma_servicio`, `plataforma_guardar_servicio`, `plataforma_descartar_solicitud` | nada |
| `plataforma_ajustar_suscripcion(p)`, `plataforma_suspender(...)` | el objeto `suscripcion` |
| `plataforma_guardar_plan(p)` | el plan; `plataforma_planes()` la lista |
| `plataforma_guardar_ajustes(p)`, `plataforma_ajustes_ver()` | `ajustes` |
| `plataforma_organizaciones(p_busqueda = null, p_estado = null, p_limite = 50, p_despues = null)` | `siguiente` es el `org_id` para pasar como `p_despues`, o `null`. `admin_correo` es el correo confirmado de quien creó la empresa |
| `plataforma_organizacion(p_org_id)` | la fila más `pagos, servicios, eventos, precio_pactado, precio_pactado_hasta` |
| `plataforma_solicitudes(p_estado = null)`, `plataforma_pagos(p_estado = null)` | listas (máximo 500). Cada solicitud trae `cuenta`: `ninguna`, `confirmada` o `sin_confirmar` |

### `POST /functions/v1/kuadra-registro`

Las acciones `enlace` y `enlace_clave` llevan `Authorization: Bearer <JWT de plataforma>`.

| Acción | Respuesta | Errores |
|---|---|---|
| `planes` | `{planes, contacto: {whatsapp, correo}}` | |
| `solicitar` (`rutas` y `plan` opcionales) | `{ok: true}` | 400, 429 (20 por IP al día) |
| `enlace` | `{token, vence, correo}` | 401, 403, 409 `no_aplica` |
| `consultar` | `{empresa, persona, correo, cuenta_existente, cuenta_confirmada}` | 410 `enlace_no_valido`, 429 (30 cada 10 min) |
| `activar` | `{ok: true, correo}` | 400, 409 `cuenta_existente` / `usuario_ocupado`, 410, 429 (10 cada 10 min), 502 |
| `enlace_clave` | `{token, vence, correo}` | 401, 403, 409 `cuenta_compartida` / `no_aplica` |
| `cambiar_clave` | `{ok: true}` (`sesiones_cerradas: false` si no se pudieron cerrar) | 400, 409, 410, 429, 502 |

`version_terminos`, `politica_version`: hasta 40 caracteres. Contraseña: 10 caracteres mínimo, 72 bytes máximo.

## Acceso temporal de soporte (migración `20261223001400`)

La empresa autoriza, PascalIA entra y **cada ingreso queda a la vista de la empresa**. Solo lectura. La concesión no tiene beneficiario fijo (`admin_id` null = cualquier administrador de la plataforma) y ya no se inserta por la API: solo con `autorizar_soporte`. `soporte_activo(org)` exige concesión sin vencer y un ingreso propio registrado hace menos de una hora; sin eso no se lee nada, tampoco directo por la API.

| RPC (schema `kuadra`) | Quién | Devuelve / efecto |
|---|---|---|
| `autorizar_soporte(p_org_id, p_motivo, p_horas)` | admin | concesión. Motivo 5 a 300 caracteres; horas 24, 72 o 168 (`22023`); ya hay una vigente: `55000`. Funciona en solo lectura |
| `soporte_estado(p_org_id)` | admin | `{vigente, historial}` (historial: últimas 20, incluida la vigente) |
| `revocar_soporte(p_concesion_id)` | admin | ya existía |
| `plataforma_soporte(p_org_id = null)` | plataforma | `[{org_id, org_nombre, motivo, creada_en, hasta}]` vigentes |
| `soporte_entrar(p_org_id)` | plataforma | `{hasta, ingreso_vence}`. Registra `soporte_ingreso` en `auditoria` y `plataforma_eventos`; con un ingreso propio aún vigente no registra otro. Sin permiso: `42501` |
| `soporte_ver(p_org_id, p_vista, p_id = null, p_busqueda = null)` | plataforma con ingreso vigente | `jsonb` según la vista. `42501` si venció, se revocó o falta el ingreso; `22023` vista, búsqueda o cliente no válidos |

Concesión: `{id, motivo, creada_en, creada_por_nombre, hasta, revocada, ingresos: [fecha]}` (hasta 50 ingresos, el más reciente primero). Nunca trae correo ni identidad de quien entró.

| Vista | Forma |
|---|---|
| `resumen` | `{rutas: [{nombre, activa, cobrador, clientes}], personas: [{nombre, usuario, rol, activo}], cajas_abiertas: [{ruta, fecha, estado}], por_verificar: {cantidad, monto}}` |
| `clientes` | `p_busqueda` de 2 letras o más (nombre o apodo, sin tildes), máximo 50: `[{id, nombre, ruta, bloqueado, creditos_vigentes}]` |
| `cliente` | `p_id`: `{id, nombre, ruta, bloqueado, creditos: [{id, estado, fecha_inicio, total, saldo, cuotas: [{numero, vencimiento, valor, saldo, estado}], pagos: [{monto, metodo, estado, fecha}]}]}`; `estado` del pago: `vigente`, `por_verificar`, `verificado`, `rechazado` o `anulado` |
| `cajas` | últimas 30: `[{ruta, fecha, estado, base_inicial, efectivo_esperado, efectivo_contado, diferencia}]` |
| `historial` | últimas 100 de auditoría: `[{fecha, actor, accion, tabla}]`, sin `datos` |

`soporte_ver` es la única puerta: las tablas siguen cerradas al soporte por la API. No devuelve documento, teléfonos, dirección, coordenadas, referencias, referencias de pago ni fotos. La app no guarda nada de lo consultado: vive en memoria.

## Varios créditos activos por cliente (migración `20261222001200`)

Un cliente puede tener varios créditos activos. Un cobro que los cubre son **varios pagos con el mismo `grupo_pago_id`**, uno por crédito (y por método si es mixto). Cada parte va a un solo `credito_id` y se verifica, rechaza o anula por separado.

**Referencia repetida.** La misma referencia y banco puede estar en varios pagos vigentes solo si comparten `grupo_pago_id`, cliente, cobrador, `sesion_caja_id`, `client_created_at` y origen, con **distinto crédito**. Cualquier otro caso sigue respondiendo `23505` (`pagos_referencia_uq`). La app debe enviar el mismo `client_created_at` en todas las partes. Una parte rechazada o anulada se puede volver a registrar con esos mismos datos.

**Oficina.** `registrar_pago_oficina` acepta `grupo_pago_id` (opcional): una llamada por crédito, con `id` distinto, por la misma persona y dentro de 10 minutos.

**Bandeja.** `cuota_esperada` suma, por cada crédito del cobro, lo que se debía en la cuota más antigua que tocó; `monto_distinto` compara el total del cobro contra esa suma. Las partes de un cobro no se marcan como referencia parecida entre sí, comparten la foto del comprobante (`foto_path` puede ser la de otra parte) y `muchos_digitales` cuenta cobros, no partes.
