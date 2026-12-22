# Planes, suscripciones y plataforma

Etapa 8, migración `20261222001100_kuadra_suscripciones.sql` y función `kuadra-registro`. Dinero en pesos enteros. En textos públicos se habla de "créditos y cobranza en ruta"; nunca se usan nombres asociados con préstamos informales.

## Planes (aprobados el 2026-12-22)

| Código | Nombre | Rutas | Mensual | Anual | Ruta adicional |
|---|---|---|---|---|---|
| `independiente` | Independiente | 1 | 69.000 | 690.000 | no admite |
| `negocio` (recomendado) | Negocio | 3 | 179.000 | 1.790.000 | 55.000 |
| `crecimiento` | Crecimiento | 8 | 399.000 | 3.990.000 | 50.000 |
| `empresa` | Empresa | 20 | 799.000 | 7.990.000 | 40.000 |

- Todas las funciones en todos los planes; clientes, créditos y usuarios sin límite. Cambian las rutas activas y la atención: Crecimiento y Empresa, soporte prioritario; Empresa, además, ayuda con la carga inicial.
- El anual equivale a 10 meses; la ruta adicional anual, a 10 veces su valor mensual.
- Precios "más IVA, si aplica". Viven en `kuadra.planes`: se cambian desde el panel y no afectan lo ya pagado.
- Prueba de 14 días con todo incluido (hasta 20 rutas), sin tarjeta y sin cobro de inscripción. No se convierte sola en pago: no hay renovación automática.

## Estados

El estado se **calcula** con la fecha de hoy en la zona de la organización; no hay tarea programada.

| Estado | Condición | Efecto |
|---|---|---|
| `prueba` | en prueba y hoy ≤ `vigente_hasta` | Todo |
| `activa` | pagada y hoy ≤ `vigente_hasta` | Todo |
| `gracia` | hasta 5 días después de `vigente_hasta` (prueba o pago) | Todo, con aviso |
| `solo_lectura` | después de la gracia | Consultar y exportar; no se registra nada |
| `suspendida` | `organizaciones.activa = false` | Sin acceso. Solo por abuso o a pedido; con motivo |

`solo_lectura_desde` = `vigente_hasta` + 6 días.

### Solo lectura

Un disparador rechaza con SQLSTATE `KU402` ("La suscripción venció: puedes consultar y exportar, pero no registrar") las inserciones y cambios en clientes, referencias, novedades, plantillas, créditos, cuotas, cajas, pagos, asignaciones, gastos, movimientos de caja, cuenta del cobrador y rutas, y las inserciones de membresías y supervisores. Aplica también a las funciones del servidor.

Siguen permitidos: desactivar una ruta (solo pasar `activa` a falso, para poder elegir un plan menor), consultar, `reporte_indicadores`, `exportar_datos`, `estado_cuenta`, desactivar personas, cambiar PIN y cerrar sesiones (seguridad), y reportar el pago.

Lo cobrado sin señal **no se pierde**: ante `KU402` el teléfono pausa la cola, conserva todo y lo envía cuando la suscripción se reactive. Nunca lo marca como rechazado.

### Límite de rutas

Rutas activas ≤ rutas del plan + adicionales (20 en prueba). Las rutas del plan se copian en la suscripción (`rutas_plan`) al confirmar el pago o ajustar el plan: editar un plan no cambia lo ya pagado. Crear o activar una más: SQLSTATE `KU403`. No se puede pasar a un plan menor con más rutas activas que su límite.

## Pago (a mano por ahora)

1. El administrador ve en "Mi plan" cuánto debe pagar y las instrucciones de pago, paga por fuera y **reporta** el pago (medio, referencia, plan, ciclo).
2. La plataforma lo **confirma** o lo rechaza con motivo. También puede registrar uno directamente.
3. Al confirmar, el periodo empieza el día siguiente a `vigente_hasta` si está en prueba, activa o gracia; si ya estaba en solo lectura, hoy. Termina un mes o un año después, menos un día. El plan y el ciclo pagados quedan vigentes de inmediato.

**Cambio con periodo vigente.** Si la suscripción está pagada y activa y el pago cambia el plan o las rutas adicionales, el periodo nuevo empieza hoy y lo no usado se descuenta: `credito` = suma, por cada pago confirmado desde el último cambio (incluido), de `floor((monto + credito) × días que quedan del periodo / días del periodo)`; hoy cuenta como día por usar. Total a pagar = precio − crédito. Si el crédito alcanza o supera el precio, no se puede hacer en línea (`55000`, "Escríbenos para hacer este cambio"); la plataforma sí puede registrarlo. Cambiar solo el ciclo es una renovación normal, sin crédito. Los días regalados por la plataforma no generan crédito.

Un pago confirmado no se borra: se anula con motivo y la vigencia vuelve al valor anterior (solo el último confirmado). `precio_pactado` (mensual del plan) con fecha límite permite mantener el precio a clientes fundadores.

## Alta de una empresa

1. La persona pide la prueba en `/planes`: nombre, empresa, correo, WhatsApp, rutas aproximadas y plan de interés, con autorización de datos y mayoría de edad sin marcar.
2. La plataforma revisa la solicitud y genera un **enlace de activación** (72 horas, un solo uso). Se envía al correo de la solicitud: así se confirma que es suyo.
3. En `/activar` la persona crea contraseña, usuario y acepta los términos. Si el correo ya tiene cuenta PascalIA, **no se cambia su contraseña**: debe entrar con ella.
4. Se crea la organización, su prueba empieza ese día y sigue una guía de inicio: ruta, cobrador, plantilla, cliente, crédito, caja.

`crear_organizacion` deja de estar disponible para cualquier cuenta: el proyecto de Supabase es compartido y las cuentas de otros productos no deben poder crear empresas aquí.

## Datos

- `planes(codigo pk, nombre, descripcion, rutas_incluidas, precio_mensual, precio_anual, precio_ruta_adicional null, soporte_prioritario, ayuda_inicial, recomendado, activo, orden)`
- `suscripciones(org_id pk, tipo 'prueba'|'pagada', plan_codigo, ciclo 'mensual'|'anual' null, rutas_adicionales, vigente_desde, vigente_hasta, precio_pactado null, precio_pactado_hasta null, creada_en, actualizada_en)`. Se crea sola con cada organización: prueba de 14 días (el primer día cuenta).
- `pagos_suscripcion(id, org_id, estado 'reportado'|'confirmado'|'rechazado'|'anulado', monto, medio, referencia, plan_codigo, ciclo, rutas_adicionales, reportado_por, reportado_en, resuelto_por, resuelto_en, motivo, periodo_desde, periodo_hasta, anterior jsonb)`; sin borrado.
- `servicios(codigo pk, nombre, descripcion, disponible, precio_mensual null)` y `servicios_org(org_id, codigo, estado 'solicitado'|'activo'|'inactivo', actualizado_en)`. Inicial: `whatsapp_api` ("Recordatorios automáticos por WhatsApp"), no disponible todavía, sin precio.
- `solicitudes(id, creada_en, persona, empresa, correo, telefono, rutas_estimadas, plan_interes, estado 'nueva'|'enlace_enviado'|'activada'|'descartada', motivo, ip_hash, token_hash, token_vence, org_id, politica_version, autorizada_en)`
- `aceptaciones(id, perfil_id, org_id, documento, version, aceptado_en)`; solo se agrega.
- `plataforma_ajustes(clave pk, valor jsonb)`: `instrucciones_pago` (texto), `contacto_whatsapp`, `contacto_correo`.
- `plataforma_eventos(id, actor, accion, org_id null, datos, creado_en)`; solo se agrega.

Nadie de la API escribe estas tablas directamente: todo pasa por funciones.

## Contrato

Fechas `AAAA-MM-DD`. Objeto **suscripción** común:

```json
{
  "org_id": "", "estado": "prueba", "tipo": "prueba", "solo_lectura": false,
  "vigente_desde": "", "vigente_hasta": "", "solo_lectura_desde": "", "dias_restantes": 0,
  "plan": { "codigo": "negocio", "nombre": "Negocio" }, "ciclo": null,
  "rutas_activas": 0, "rutas_limite": 20, "rutas_adicionales": 0
}
```

`dias_restantes` son los días hasta `vigente_hasta` (negativo si pasó). `mis_contextos` y `descargar_ruta` agregan la clave `suscripcion` con este objeto (todos los roles).

### Empresa

| RPC | Quién | Resultado |
|---|---|---|
| `mi_suscripcion(p_org_id)` | admin | `{suscripcion, planes: [plan…], pagos: [últimos 24], servicios: [{codigo, nombre, descripcion, disponible, precio_mensual, estado}], ajustes: {…}, precio_pactado, precio_pactado_hasta}` |
| `calcular_precio(p_org_id, p_plan, p_ciclo, p_rutas_adicionales)` | admin o plataforma | `{total, base, adicionales, credito, pactado: bool, desde, hasta}` (`total` ya descuenta `credito`) |
| `reportar_pago_suscripcion(p)` | admin | `p = {id, org_id, plan, ciclo, rutas_adicionales, medio, referencia}`; el monto lo calcula el servidor. Uno pendiente a la vez. Idempotente por `id` |
| `solicitar_servicio(p_org_id, p_codigo)` | admin | solo si está disponible |
| `activar_solicitud(p_token, p_usuario, p_persona, p_version_terminos)` | cuenta con sesión cuyo correo confirmado es el de la solicitud | `org_id` |

### Plataforma (`plataforma_admins`; los demás reciben `42501`)

| RPC | Resultado |
|---|---|
| `plataforma_resumen()` | `{organizaciones: {prueba, activa, gracia, solo_lectura, suspendida}, solicitudes_nuevas, pagos_por_confirmar, vencen_7_dias, ingreso_mes, mensual_recurrente}` |
| `plataforma_organizaciones(p_busqueda, p_estado, p_limite, p_despues)` | `{filas: [{suscripcion, nombre, creada_en, admin_nombre, admin_correo, usuarios, ultima_actividad}], siguiente}` |
| `plataforma_organizacion(p_org_id)` | lo anterior más pagos, servicios y eventos |
| `plataforma_pagos(p_estado)` | pagos con nombre de la organización |
| `plataforma_registrar_pago(p)` | `{id, org_id, plan, ciclo, rutas_adicionales, monto, medio, referencia, motivo}`; nace confirmado; monto distinto del calculado exige motivo |
| `plataforma_resolver_pago(p_id, p_accion, p_motivo)` | `confirmar`, `rechazar` o `anular` |
| `plataforma_ajustar_suscripcion(p)` | `{org_id, plan?, rutas_adicionales?, vigente_hasta?, precio_pactado?, precio_pactado_hasta?, motivo}` |
| `plataforma_suspender(p_org_id, p_suspender, p_motivo)` | cambia `activa` |
| `plataforma_guardar_plan(p)`, `plataforma_planes()` | crear o editar; los códigos no se borran, se desactivan |
| `plataforma_servicio(p_org_id, p_codigo, p_estado)`, `plataforma_guardar_servicio(p)` | |
| `plataforma_solicitudes(p_estado)`, `plataforma_descartar_solicitud(p_id, p_motivo)` | sin `token_hash` ni `ip_hash`; cada solicitud trae `cuenta: 'ninguna'\|'confirmada'\|'sin_confirmar'` (cuenta de Auth con ese correo) |
| `plataforma_guardar_ajustes(p)`, `plataforma_ajustes_ver()` | |

La plataforma ve cuentas, planes y conteos de rutas y usuarios. **No** ve clientes, créditos, saldos ni recaudos de las empresas; eso solo con una concesión de soporte dada por la empresa.

### Función `kuadra-registro` (`verify_jwt = false`, CORS como las demás)

`POST {accion, …}`:

- `planes` → `{planes, contacto}`: planes activos para la página pública.
- `solicitar` `{persona, empresa, correo, telefono, rutas, plan, autoriza_datos: true, mayor_edad: true, politica_version, sitio}` → `{ok: true}` siempre igual, exista o no el correo. `sitio` es una trampa para robots: si viene lleno, responde igual y no guarda. Máximo 20 por IP (los celulares comparten IP) y 3 por correo al día. Los intentos por IP se borran a los 2 días.
- `enlace` `{solicitud_id}` (JWT de plataforma) → `{token, vence, correo}`. Se guarda solo el hash; generar otro invalida el anterior.
- `consultar` `{token}` → `{empresa, persona, correo, cuenta_existente, cuenta_confirmada}` o 410 si no sirve.
- `activar` `{token, contrasena, usuario, persona, version_terminos, acepta: true}` → `{ok, correo}`. Con cuenta existente: 409 `cuenta_existente` sin tocar nada (la app usa entonces la RPC `activar_solicitud`). Si algo falla después de crear la cuenta, se deshace.
- `enlace_clave` `{org_id}` (JWT de plataforma) → enlace de 2 horas para que el administrador que creó la empresa cambie su contraseña, solo si su cuenta es exclusiva de Kuadra (`app_metadata.kuadra`); si no, 409.
- `cambiar_clave` `{token, contrasena}` → `{ok}` y cierra las demás sesiones.

El token viaja en el fragmento de la dirección (`/activar#t=…`), que no llega a los registros del servidor. Contraseña: mínimo 10 caracteres. Nunca se registran tokens, contraseñas ni correos.

## Pago en línea con Wompi (segunda tanda)

Decidido el 2026-12-22: además de Nequi, Bre-B y cuenta bancaria, se podrá pagar con tarjeta por Wompi. Se adapta el patrón ya hecho en `pascalia-web/supabase/pascalpdf` (Web Checkout con firma de integridad).

- Migración y función propias (`kuadra-pagos`), aparte de la primera tanda. Los pagos se guardan en `pagos_suscripcion` con medio `wompi`.
- El servidor calcula el monto y la firma de integridad; el secreto nunca llega al navegador.
- Un pago se confirma solo, sin intervención de la plataforma, únicamente cuando el servidor consulta la transacción en Wompi y coinciden referencia, monto, moneda y estado `APPROVED`. Se intenta al volver del pago y con el aviso (evento firmado) de Wompi. Confirmar dos veces no suma dos periodos.
- Kuadra no recibe ni guarda datos de tarjetas. No hay renovación automática: cada pago lo inicia la persona.
- Sin las llaves configuradas, la opción no aparece y el pago a mano sigue funcionando.

### Contrato

**Secretos de la función** (propios de Kuadra, no se reutilizan los de otros productos del proyecto): `KUADRA_WOMPI_PUBLICA`, `KUADRA_WOMPI_INTEGRIDAD`, `KUADRA_WOMPI_EVENTOS`. La opción está disponible solo con los tres y si son del mismo ambiente: `pub_prod_`/`prod_integrity_`/`prod_events_` (API `https://production.wompi.co/v1`) o `pub_test_`/`test_integrity_`/`test_events_` (API `https://sandbox.wompi.co/v1`). Con llaves de prueba la app dice "Modo de prueba: no se cobra" y un pago de prueba **nunca** da un periodo: queda `por_revisar` con motivo `prueba`.

**Tabla `kuadra.pagos_en_linea`** (intentos; aparte de `pagos_suscripcion` para que un pago abandonado no bloquee el reporte a mano): `referencia` (PK, `KUA-` + 32 hexadecimales), `pago_id` uuid único, `org_id`, `creado_por`, `plan_codigo`, `ciclo`, `rutas_adicionales`, `monto`, `credito`, `cambio`, `base_reporte`, `pruebas` boolean, `estado`, `wompi_id` único, `wompi_estado`, `medio`, `motivo`, `creado_en`, `vence_en`, `resuelto_en`, `cerrado_por`, `cerrado_en`, `nota_cierre`. Sin acceso directo de `authenticated`; sin borrado; datos comerciales inmutables.

Estados: `creado` → `aprobado` | `rechazado` | `por_revisar`; `rechazado` → `aprobado` | `por_revisar` (Wompi permite reintentar con la misma referencia); `aprobado` → `por_revisar` (Wompi anuló la transacción); `por_revisar` → `cerrado`; `cerrado` → `por_revisar` solo si llega otra transacción aprobada. `por_revisar` significa que hubo dinero y no se pudo aplicar, o que se anuló después de aplicarlo: nunca se pierde en silencio ni se revierte solo.

**RPC**
- `crear_pago_en_linea(p_org_id, p_plan, p_ciclo, p_rutas_adicionales, p_actor uuid, p_pruebas boolean)` → `{referencia, monto, vence}`. Solo `service_role`; valida que `p_actor` sea administrador activo de la organización (activa). Mismas reglas que `reportar_pago_suscripcion` (cabe en el plan, plan disponible, crédito que cubre todo → "Escríbenos"), mínimo 1.500 pesos, vence en 1 hora, máximo 20 intentos por organización en 24 horas (SQLSTATE 54000).
- `confirmar_pago_en_linea(p_referencia, p_wompi_id, p_estado, p_centavos, p_moneda, p_medio, p_pruebas)` → `{estado, motivo, org_id}`. Solo `service_role`. Bloquea primero la suscripción y luego el intento. `APPROVED` con monto×100, `COP` y ambiente iguales: inserta el pago (`medio` `wompi`, `referencia` = la de Kuadra) y lo aplica con `aplicar_pago_suscripcion`, todo o nada; si no se puede (ya hay un reporte a mano por confirmar, la suscripción cambió, no cabe), `por_revisar` con motivo. Repetir el mismo aviso no cambia nada. Una segunda transacción aprobada distinta para la misma referencia: `por_revisar`, motivo `duplicado`. `PENDING` no cambia el estado.
- `estado_pago_en_linea(p_org_id, p_referencia)` → `{estado, monto}`; administrador de la organización. No da otra información.
- `plataforma_en_linea(p_estado default null)` y `plataforma_cerrar_en_linea(p_referencia, p_nota)` (nota obligatoria, solo desde `por_revisar`, deja evento). `plataforma_resumen` agrega `en_linea_por_revisar`.

**Función `kuadra-pagos`** (`verify_jwt = false`; CORS y formato de error iguales a `kuadra-registro`)
- `POST {accion:'disponible'}` → `{disponible, pruebas}`.
- `POST {accion:'crear', org_id, plan, ciclo, rutas_adicionales}` con sesión → `{url, referencia, monto}`. `url` es `https://checkout.wompi.co/p/` con `public-key`, `currency=COP`, `amount-in-cents`, `reference`, `expiration-time` (ISO 8601 UTC con milisegundos y `Z`), `redirect-url` y `signature:integrity` = SHA-256 hexadecimal de referencia+centavos+`COP`+vencimiento+secreto. `redirect-url` = origen permitido de la petición + `/plan?pago=<referencia>` (Wompi agrega `id`). No se envían correo ni nombre.
- `POST {accion:'verificar', org_id, referencia, id}` con sesión → `{estado}`. Comprueba con `estado_pago_en_linea` (con el JWT de la persona) que el intento es de su organización, consulta `GET /transactions/{id}` y exige que la referencia de la transacción sea la misma.
- `POST /kuadra-pagos/eventos` (aviso de Wompi, sin CORS): valida `signature.checksum` = SHA-256 de los valores de `signature.properties` (rutas dentro de `data`, en ese orden, sin separadores) + `timestamp` + secreto de eventos, en tiempo constante. Firma mala: 401. Después **vuelve a consultar** la transacción en Wompi y usa solo esa respuesta. Referencias que no empiezan por `KUA-` u otros eventos: 200 sin hacer nada. Fallo temporal: 503, para que Wompi reintente.
- Nunca se registran llaves, tokens ni el cuerpo del aviso.

## Precio frente a cobro por uso

Se revisó el cobro semanal por ruta con movimiento (Try Controller: $26.000 por semana, cotización del 2026-12-22). Se mantienen los planes por rutas activas. Una ruta desactivada no cuenta para el límite.
