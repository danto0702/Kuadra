# Caja

Cierre de caja, arqueo ciego y congelamiento (etapa 5, migración `20261222000800_kuadra_caja.sql`). Todos los valores son pesos enteros. Los números de los ejemplos son inventados para explicar la regla.

## Ecuación

```
esperado = B0 + I + R_efectivo + D_cobrador - C_efectivo - G_aprobados - E_parciales
diferencia = contado - esperado
```

| Término | Qué es |
|---|---|
| B0 | Base inicial al abrir |
| I | Inyecciones de efectivo (las registra admin o supervisor) |
| R_efectivo | Cobros en efectivo no anulados ni rechazados |
| D_cobrador | Pagos digitales a la cuenta del cobrador no anulados ni rechazados (él debe entregarlos) |
| C_efectivo | Créditos desembolsados en efectivo desde la caja |
| G_aprobados | Gastos no rechazados que no requieren aprobación o ya fueron aprobados |
| E_parciales | Entregas parciales **confirmadas** |

Los digitales a cuenta del negocio no entran: esa plata nunca pasa por el cobrador. La parte digital de un pago mixto sigue la misma regla según la cuenta.

El servidor la calcula en `kuadra.terminos_caja`; el teléfono, en `ecuacionCaja` (`packages/dominio/src/caja.ts`). Ambos se prueban con `supabase/tests/casos_caja.json`.

### Ejemplo

B0 100.000, inyección 10.000, efectivo 62.000, digital al cobrador 15.000, desembolso 40.000, gastos aprobados 11.000, entrega confirmada 25.000:

`100.000 + 10.000 + 62.000 + 15.000 - 40.000 - 11.000 - 25.000 = 111.000`

Si quien recibe cuenta 106.000, faltan 5.000. Si cuenta 113.000, sobran 2.000.

## Estados

`abierta` → `precerrada` → `cerrada`. No se devuelve.

- **Abrir**: admin o supervisor, una caja por ruta y día, o varias de una vez. Repetir la apertura devuelve la existente.
- **Precierre**: el cobrador declara el efectivo. Funciona sin señal: queda en la cola detrás de lo que registró antes.
- **Cierre**: admin o supervisor escribe lo que recibió. Con gastos por aprobar o entregas por confirmar no se puede cerrar. Faltante: `descuento_cobrador` (cargo en su cuenta) o `novedad_justificada` (nota obligatoria). Sobrante: nota obligatoria. Cerrada, se guardan los términos y no cambia más.

### Pagos y gastos que llegan tarde

- En precierre se aceptan los registros del cobrador con `client_created_at` anterior o igual al del precierre (estaban en el teléfono sin enviar); el esperado se recalcula. Los posteriores se rechazan con "La caja ya está en precierre: no se registran cobros, gastos ni entregas en esta jornada".
- En caja cerrada no entra nada. La única modificación admitida es la verificación de un pago digital pendiente.
- La hora del precierre nunca queda por delante de la del servidor, aunque el teléfono esté adelantado.
- Límites conocidos: la hora es la del teléfono (alguien que la manipule puede colar un registro durante el precierre; un cobro en efectivo solo le sube lo que debe entregar y un gasto queda a la vista de quien cierra). Si quien cierra no espera a que otro teléfono sincronice, esos registros se rechazan.

### Entregas parciales

La que registra el cobrador queda `por_confirmar` y **no resta** hasta que admin o supervisor confirma que la recibió. Así el cobrador no puede bajar su propio esperado. Las que registra admin o supervisor nacen confirmadas.

## Arqueo ciego

Con `organizaciones.config.arqueo_ciego = true` (o la marca de la sesión) el cobrador no recibe `esperado` ni `diferencia` mientras la caja no esté cerrada: ni por `resumen_caja`, ni en la respuesta de `precerrar_caja`, ni en `descargar_ruta`, ni leyendo `sesiones_caja` (esas columnas están vacías hasta el cierre), y la pantalla no los calcula. Sí ve sus propios cobros y gastos: con ellos podría sumar por su cuenta.

## Tope de gasto

Se toma `rutas.tope_gasto_diario`; si no hay, el de la membresía del cobrador y luego `config.tope_gasto_diario`. Lo que pase el tope del día exige foto y queda por aprobar. El tope de cada persona y el de la empresa, y el arqueo ciego, se ponen en Configuración (Personas y Empresa); el tope por ruta aún no tiene pantalla.

## Cuenta del cobrador

`kuadra.cuenta_cobrador` es de solo inserción. `saldo = cargos - abonos`: positivo, el cobrador debe; negativo, la empresa le debe.

| Tipo | Origen | Cómo nace |
|---|---|---|
| cargo | `faltante_arqueo` | al cerrar con faltante y `descuento_cobrador` |
| cargo | `cargo_manual` | lo registra el admin con motivo (también sirve para anotar que se le pagó un saldo a favor) |
| abono | `abono_cobrador`, `condonacion` | los registra el admin con motivo, sin superar la deuda |
| abono | `reintegro_rechazo_post_cierre` | al rechazar un digital del cobrador con la caja cerrada, si el admin confirma |

## Rechazo de un digital del cobrador con la caja cerrada

El pago ya contaba dentro del `esperado`, así que al cerrar el cobrador respondió por ese dinero. Al rechazarlo, el cliente vuelve a deber, el arqueo cerrado **no cambia**, **nunca se genera un cargo** y, si el cobrador lo puso, se le reintegra. Aprobarlo no cambia nada.

`reintegro = monto - la parte del faltante que se justificó`

Ejemplos con un pago de 10.000 rechazado (esperado 10.000):

| Al cerrar | Cargo del faltante | Reintegro (abono) | Efecto neto en su cuenta |
|---|---|---|---|
| Entregó 10.000 | ninguno | 10.000 | 10.000 a su favor |
| No entregó y se le descontó | 10.000 | 10.000 | 0 |
| No entregó, novedad justificada | ninguno | ninguno | 0 |
| Entregó 4.000, 6.000 justificados | ninguno | 4.000 | 4.000 a su favor |
| Entregó 4.000, 6.000 descontados | 6.000 | 10.000 | 4.000 a su favor |

Con varios rechazos de la misma jornada, el faltante justificado se descuenta una sola vez: con dos pagos de 10.000 y 10.000 justificados, el primer rechazo no reintegra nada y el segundo reintegra 10.000. Una caja cerrada antes de esta etapa con faltante sin tratamiento se trata como no cubierta por el cobrador.

### Quién confirma

El sistema calcula y propone (`proponer_reintegro`); el administrador confirma en la pantalla de rechazo o elige "Sin movimiento" con motivo, que queda en la auditoría. Si hay reintegro que proponer, el supervisor no puede rechazar ese pago (sí aprobarlo). Si no hay nada que reintegrar, rechaza como siempre. El servidor exige que el valor confirmado sea el que propone en ese momento: si cambió (por otro rechazo de la misma jornada), rechaza la solicitud y hay que revisarla.

La pantalla pide la propuesta al abrir el rechazo, así que necesita conexión. Al decidir dos pagos de una misma jornada con faltante justificado, hay que esperar a que se envíe el primero (5 segundos) antes de abrir el segundo.
