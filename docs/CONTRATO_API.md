# Contrato entre la app y el servidor (etapa 3)

Proyecto Supabase: `https://dfzoqenxvpqkzkuakmli.supabase.co`, clave publicable `sb_publishable_G5iw4LT4fX6uzHxmOskAjw_nvNqffbe` (pública por diseño; la seguridad la da RLS). Schema de datos: `kuadra` (cliente: `supabase.schema('kuadra')`, o cabeceras `Accept-Profile`/`Content-Profile: kuadra`).

## Acceso con usuario + PIN

- Usuario: `^[a-z0-9._-]{3,32}$`, único global. PIN: exactamente 6 dígitos.
- Cada perfil tiene en Auth un correo sintético `u-<perfil_id>@usuarios.kuadra.pascalia.lat` (dominio sin buzones; nunca se envía correo) y contraseña `base64url(HMAC-SHA256(KUADRA_PIN_PEPPER, perfil_id + ":" + pin))`. El pepper solo vive en las Edge Functions: el PIN solo no sirve contra `/auth/v1/token`.

### `POST /functions/v1/kuadra-acceso`
Entrada `{ "usuario": "jperez", "pin": "123456" }`.
- 200 `{ "access_token", "refresh_token", "expires_at", "perfil": { "id", "usuario", "nombre" } }`
- 401 `{ "error": "credenciales" }` (mismo mensaje si el usuario no existe).
- 423 `{ "error": "bloqueado", "hasta": "<ISO>" }` tras 5 fallos seguidos (bloqueo 15 min; se duplica en cada bloqueo consecutivo, máx. 24 h). Éxito reinicia el contador.
- 429 si se excede el límite por IP.
La sesión resultante se refresca con el cliente normal de Supabase (`refresh_token`).

### `POST /functions/v1/kuadra-usuarios` (requiere JWT de admin de la org)
- `{ "accion": "crear", "org_id", "usuario", "nombre", "telefono?", "rol": "cobrador|supervisor|bodeguero|admin", "pin" }` → `{ "perfil_id" }`. Si el usuario ya existe (otra org), solo agrega la membresía (el PIN no cambia).
- `{ "accion": "cambiar_pin", "org_id", "perfil_id", "pin" }` admin de una org donde la persona es miembro; o la propia persona con `{ "accion": "cambiar_pin", "pin_actual", "pin" }`.
- `{ "accion": "cerrar_sesiones", "org_id", "perfil_id" }` → revoca refresh tokens (pérdida o robo del celular).

### RPC `kuadra.crear_organizacion(p_nombre text, p_usuario text, p_nombre_persona text)` → uuid
Para el dueño autenticado (alta normal por correo en Supabase Auth): crea organización, su perfil (si no existe) y membresía admin.

## Lectura

### RPC `kuadra.mis_contextos()` → jsonb
`[{ "org_id", "org_nombre", "rol", "config", "rutas": [{ "id", "nombre", "cobrador_id" }] }]`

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
