# Reportes, exportación y comprobantes

Etapa 7, migración `20261222001000_kuadra_reportes.sql`. Todo el dinero va en pesos enteros; los porcentajes, en puntos básicos enteros (`bp`, 10.000 = 100 %) y `null` cuando el denominador es cero (la pantalla dice "Sin datos", nunca 0 %).

## Quién ve qué

| Función | Admin | Supervisor | Cobrador | Bodeguero |
|---|---|---|---|---|
| Indicadores (`reporte_indicadores`) | Toda la organización | Solo rutas que supervisa | No | No |
| Exportar (`exportar_datos`) | Toda la organización | Solo rutas que supervisa | No | No |
| Estado de cuenta (`estado_cuenta`) | Sí | Rutas que supervisa | Clientes de su ruta | No |

Los permisos los aplica el servidor. La exportación deja un registro en la auditoría (quién, qué, rango, ruta), sin copiar los datos exportados.

## Definiciones

- **Fecha de un pago**: la fecha de su jornada de caja; si no tiene, el día local (zona de la organización) de `least(client_created_at, synced_at)`. Así el reporte cuadra con los cierres.
- **Pago vigente**: no anulado y no rechazado. Los digitales por verificar cuentan como recaudados y además se muestran aparte.
- **Recaudado**: suma de pagos vigentes del periodo, sin `compensacion` (es un movimiento interno de renovación, no entró plata).
- **Esperado**: suma del valor de las cuotas que vencen en el periodo, de créditos no anulados. De un crédito refinanciado solo cuentan las que vencían antes del día de su compensación.
- **Efectividad** = recaudado / esperado. Puede pasar de 100 % si pagan atrasos o por adelantado.
- **Cartera activa**: saldo de los créditos `activo`. Se muestra el saldo total y su parte de capital.
- **Saldo de capital de un crédito** = `floor(saldo * capital / total)`. Kuadra no reparte cada abono entre capital e interés, así que es proporcional.
- **PAR n** = saldo de capital de créditos con `dias_mora > n` / saldo de capital de la cartera activa, para n = 0, 7, 15 y 30. Numerador y denominador usan la misma base (capital). Días de mora después de los días de gracia.
- **Envejecimiento**: saldo y número de créditos activos por `rango_aging` (al día, 1-7, 8-15, 16-30, más de 30).
- **Intereses recaudados** = por pago vigente del periodo, `floor(monto * interes_total / total)`, sin compensaciones.
- **Resultado operativo** = intereses recaudados − gastos aprobados del periodo. Es una estimación: no incluye comisiones bancarias, salarios ni provisión de cartera, y la pantalla lo dice.
- **Gasto aprobado**: no rechazado y que no requiere aprobación o ya fue aprobado. Su fecha es la de la jornada.
- **Colocado**: capital de créditos no anulados con `fecha_inicio` en el periodo.

Cartera, PAR y envejecimiento son **de hoy**, no del periodo: el rango de fechas no los cambia y la pantalla los separa.

## Contrato

### `reporte_indicadores(p_org_id uuid, p_desde date, p_hasta date, p_ruta_id uuid default null) returns jsonb`

Rango de 1 a 366 días. Todo el periodo (cifras y serie) termina en `min(hasta, hoy)`; `hasta` devuelve lo pedido y, si `desde` es futuro, la serie va vacía. Ruta no visible: error `42501`. Rango inválido: `22023`.

```json
{
  "desde": "2026-12-01", "hasta": "2026-12-22", "hoy": "2026-12-22",
  "periodo": {
    "recaudado": 0, "efectivo": 0, "digital": 0, "por_verificar": 0, "num_pagos": 0,
    "esperado": 0, "efectividad_bp": null,
    "intereses": 0, "gastos": 0, "resultado": 0,
    "colocado": 0, "creditos_nuevos": 0
  },
  "cartera": {
    "saldo": 0, "saldo_capital": 0, "creditos": 0, "clientes": 0,
    "par": [{ "dias": 0, "capital": 0, "bp": null }],
    "aging": [{ "rango": "al_dia", "saldo": 0, "creditos": 0 }]
  },
  "serie": [{ "fecha": "2026-12-01", "recaudado": 0, "esperado": 0 }],
  "rutas": [{
    "ruta_id": "uuid", "nombre": "", "cobrador": null,
    "recaudado": 0, "esperado": 0, "efectividad_bp": null,
    "intereses": 0, "gastos": 0, "resultado": 0,
    "saldo": 0, "saldo_mora": 0, "creditos": 0
  }]
}
```

`serie` trae todos los días del rango, también los que están en cero. `aging` siempre trae los cinco rangos en orden y `par` los cuatro umbrales. `saldo_mora` es el saldo de créditos con `dias_mora > 0`. La suma de `rutas` es igual a los totales.

### `exportar_datos(p jsonb) returns jsonb`

Entrada: `{org_id, conjunto, desde, hasta, ruta_id, cursor, limite}`. `conjunto` es `cartera`, `cuotas`, `clientes`, `pagos`, `gastos`, `cierres` o `movimientos_caja`. `desde` y `hasta` solo se aplican a pagos, gastos, cierres y movimientos (null = todo). `limite` de 1 a 2000 (por defecto 1000). `cursor` es el valor devuelto por la página anterior; con `cursor` null se escribe el registro de auditoría. El cursor solo sirve para la misma persona, organización, conjunto y filtros, durante 24 horas.

Salida: `{conjunto, filas: [...], siguiente: cursor | null}`. Cada fila es un objeto plano:

- **cartera** (todos los créditos, en cualquier estado): `credito_id, ruta, cobrador, cliente, negocio, documento, telefono, direccion, fecha_inicio, frecuencia, estado, capital, interes_total, total, num_cuotas, cuotas_pagadas, pagado, saldo, saldo_capital, dias_mora, proxima_cuota, proxima_cuota_saldo`
- **cuotas**: `credito_id, cliente, ruta, numero, vencimiento, valor, pagado, saldo, estado_credito`
- **clientes**: `cliente_id, ruta, nombre, negocio, documento, telefono, direccion, lat, lng, creado_en`
- **pagos** (también anulados y rechazados): `pago_id, fecha, hora, ruta, cobrador, cliente, credito_id, metodo, cuenta_destino, banco, referencia, monto, verificacion, estado (vigente | anulado | rechazado), motivo, origen`
- **gastos**: `gasto_id, fecha, ruta, cobrador, categoria, monto, nota, estado (aprobado | por_aprobar | rechazado)`
- **cierres**: `sesion_id, fecha, ruta, cobrador, estado, base_inicial, inyecciones, efectivo, digital_cobrador, desembolsos, gastos, entregas, esperado, contado, diferencia, resolucion, nota`
- **movimientos_caja**: `movimiento_id, fecha, ruta, cobrador, tipo, monto, estado, nota`

### `estado_cuenta(p_cliente_id uuid) returns jsonb`

```json
{
  "org": { "nombre": "", "zona_horaria": "" },
  "emitido_en": "timestamptz",
  "cliente": { "id": "", "nombre": "", "apodo": null, "documento": null, "telefono": null },
  "creditos": [{
    "id": "", "fecha_inicio": "", "estado": "", "capital": 0, "interes_total": 0, "total": 0,
    "pagado": 0, "saldo": 0, "dias_mora": 0,
    "paz_y_salvo": false, "pagado_en": null,
    "cuotas": [{ "numero": 1, "vencimiento": "", "valor": 0, "pagado": 0, "saldo": 0 }],
    "pagos": [{ "id": "", "fecha": "", "metodo": "", "banco": null, "referencia": null, "monto": 0, "verificacion": "", "estado": "vigente" }]
  }]
}
```

Créditos del más nuevo al más viejo, sin los anulados y solo de rutas visibles para quien consulta. `pagos` incluye anulados, rechazados y compensaciones, marcados. `paz_y_salvo` es verdadero solo si el estado es `pagado`, el saldo es cero y no queda ningún pago vigente por verificar en ese crédito. `pagado_en` es la fecha del último pago vigente, solo si hay paz y salvo.

## Archivos

- **Excel**: un archivo con una hoja por conjunto, montos como números, fechas como fechas, encabezado fijo.
- **CSV**: un archivo por conjunto, UTF-8 con BOM, separado por punto y coma (lo que abre bien Excel en español). Las celdas de texto que empiezan por `=`, `+`, `-`, `@`, tabulador o retorno se anteponen con `'` para que no se ejecuten como fórmula. En Excel el texto se guarda como texto.
- **PDF**: resumen de indicadores, cartera, estado de cuenta, comprobante de pago y paz y salvo.

Todo se genera en el dispositivo. Los archivos llevan datos personales de los clientes: la pantalla lo advierte antes de exportar.

## Comprobantes

El cobrador los envía al momento de cobrar o después, desde Cobros o la ficha del cliente:

- **WhatsApp**: mensaje de texto con `wa.me`, desde el WhatsApp del propio teléfono.
- **PDF**: se comparte con el menú del teléfono (que incluye WhatsApp) si el navegador admite archivos; si no, se descarga. Funciona sin señal.

El comprobante no es una factura electrónica y lo dice. Un digital sin verificar sale "Por verificar". Un pago anulado o rechazado no genera comprobante. El saldo que muestra un cobro sin sincronizar es provisional.

## Fuera de esta etapa

Comisiones y nómina, provisión de cartera, comisiones bancarias, envío automático por WhatsApp Business API y portal del cliente.
