# Motor de créditos (`@kuadra/dominio`)

Código puro, sin dependencias de runtime, en `packages/dominio/src`. Reglas generales:

- Dinero en **enteros** (pesos COP). Tasas en **puntos básicos** enteros (100 bp = 1 %).
- Fechas como `'YYYY-MM-DD'` con aritmética de días en **UTC** (`fechas.ts`); nunca zona horaria local.
- Redondeo **half-up** al peso: `redondeoMedio(num, den) = piso((2·num + den) / (2·den))`.
- Los cálculos intermedios del plan usan BigInt. Si el total del crédito supera el entero seguro (2^53 − 1) se rechaza con un `RangeError` descriptivo.
- La responsabilidad de que las tasas configuradas cumplan la ley (usura) es del cliente que configura el servicio.

## 1. Festivos (`festivos.ts`)

Años 1984-2199 (fuera de rango lanza error). Para Colombia:

- Fijos: 1 ene, 1 may, 20 jul, 7 ago, 8 dic, 25 dic.
- Trasladables al lunes siguiente (Ley 51 de 1983, Emiliani): 6 ene, 19 mar, 29 jun, 15 ago, 12 oct, 1 nov, 11 nov. Si ya es lunes, no se mueven.
- Basados en Pascua (algoritmo anónimo gregoriano): Jueves Santo = Pascua − 3 y Viernes Santo = Pascua − 2 (sin traslado); Ascensión = Pascua + 43, Corpus Christi = Pascua + 64, Sagrado Corazón = Pascua + 71 (siempre lunes).
- Si dos festivos coinciden (p. ej. 2025-06-30), se fusionan en una entrada con ambos nombres.
- Extensible: `registrarCalendario('MX', (anio) => [...])`; `esFestivo(fecha, pais = 'CO')`. País sin calendario lanza error (no se ignora en silencio).

## 2. Calendario (`calendario.ts`)

`generarVencimientos({fechaInicio, frecuencia, cadaKDias?, numCuotas, excluirDomingos, excluirFestivos, pais})`.

- La primera cuota es el primer periodo **después** de `fechaInicio`.
- `diaria`: días consecutivos saltando los excluidos.
- `semanal` (+7), `quincenal` (+15 días), `cada_k_dias` (+k), `mensual` (mismo día del mes que `fechaInicio`; si no existe se usa el último día del mes, y el ancla se conserva: 31 ene, 28/29 feb, 31 mar).
- Para las no diarias la fecha nominal del periodo `k` se calcula desde `fechaInicio`; si cae en día excluido se corre al siguiente día no excluido, **sin acumular** el corrimiento en los periodos siguientes.
- Las fechas son estrictamente crecientes: si el ajuste colisiona con la cuota previa, se sigue corriendo.

## 3. Plan (`plan.ts`)

`generarPlan({capital, modalidad, tasaBp, numCuotas, ...calendario, redondearA?})` devuelve `{interesTotal, total, cuotas[{numero, vencimiento, valor}]}`.

Invariantes: `suma(cuotas) = total = capital + interesTotal`; todas las cuotas > 0; `numCuotas` exactas (1 en `abono_libre`); vencimientos crecientes.

**Reparto en cuotas iguales:** `base = redondeoMedio(total, n)`; la última cuota es `total − (n−1)·base` (recibe el residuo). Si eso fuera ≤ 0 se usa `piso(total/n)`.

### tasa_fija_capital
`interes = redondeoMedio(capital · tasaBp, 10000)`, `total = capital + interes`, cuotas iguales. `tasaBp` es la tasa **total** del crédito.
Ejemplo: 100.000 al 20 % (2000 bp), 24 cuotas diarias → interés 20.000, total 120.000, 24 cuotas de 5.000.

### saldo_insoluto
`tasaBp` es **por periodo**. Abono a capital constante `a = piso(capital/n)` (la última cuota abona todo el saldo restante). Cuota `i` = `abono_i + redondeoMedio(saldo_{i-1} · tasaBp, 10000)`. Cuotas decrecientes (salvo la última por el residuo de capital).
Ejemplo: 1.000.000, 3 % por periodo, 4 cuotas → 280.000, 272.500, 265.000, 257.500; interés 75.000.

### cuota_fija (sistema francés)
`tasaBp` por periodo, `i = b/10000`. Cuota exacta `C = P·i / (1 − (1+i)^−n)`, calculada con **BigInt racional**: `C = P·b·(D+b)^n / (D·((D+b)^n − D^n))`, con `D = 10000` (si `b = 0`, `C = P/n`). Se redondea half-up y se simula la amortización con interés redondeado por periodo; la última cuota = saldo restante + su interés (absorbe el error de redondeo). Si la cuota redondeada agota el saldo antes de la última (tasas altas con muchos periodos, o capitales muy pequeños), se usa la **mayor** cuota entera que deja la última > 0 (bisección). En esos casos extremos la última cuota concentra casi todo el capital.
Ejemplo: 1.000.000, 3 % por periodo, 4 cuotas → 4 cuotas de 269.027 (total 1.076.108).

### abono_libre
Una sola cuota con vencimiento = último vencimiento del calendario de `numCuotas`; valor = `capital + redondeoMedio(capital · tasaBp, 10000)`.
Ejemplo: 200.000 al 10 %, límite en el 3.er periodo → una cuota de 220.000.

### Redondeo comercial (`redondearA`)
Cada cuota salvo la última se redondea **hacia arriba** al múltiplo (100, 1000...). La última absorbe la diferencia para conservar el `total`. Si queda ≤ 0 lanza un error ("la última cuota ...").
Ejemplo: 100.000 sin interés, 3 cuotas, `redondearA: 1000` → 34.000, 34.000, 32.000.

## 4. Abonos FIFO (`fifo.ts`)

Regla exacta (el SQL del servidor debe replicarla):

1. `saldo = valor − pagado`; se ignoran las cuotas con saldo ≤ 0.
2. Orden: `vencimiento ASC, numero ASC, id ASC`.
3. Con `restante = monto`, por cada cuota: `aplicado = min(restante, saldo)`; `restante −= aplicado`; se registra `{cuotaId, aplicado}` mientras `restante > 0`.
4. `sobrante = restante`. Es > 0 solo si el abono excede la deuda total.

Estado: `pagado = 0` → `pendiente`; `0 < pagado < valor` → `parcial`; `pagado ≥ valor` → `pagada`.
Propiedad de composición: aplicar `a` y luego `b` deja el mismo estado final que aplicar `a + b`.
Ejemplo: cuotas c1 (1000, pagado 400), c2 (1000), c3 (1000); abono 1800 → c1 600, c2 1000, c3 200.

## 5. Mora (`mora.ts`)

`diasMora(cuotas, hoy, diasGracia)` = `max(0, hoy − vencimiento de la cuota impaga más antigua − diasGracia)`; 0 si no hay saldo. Aging: `al_dia` (0), `1_7`, `8_15`, `16_30`, `mas_30`.
Ejemplo: más antigua impaga vence 2026-01-12, hoy 2026-01-20, gracia 3 → 5 días → `1_7`.

## 6. Renovación (`renovacion.ts`)

`calcularRenovacion({saldoPendienteAnterior, nuevoCapital, permitirMenor = false})` → `{saldoDescontado, efectivoAEntregar, saldoRestante}`. `efectivoAEntregar = nuevoCapital − saldo`. Si `nuevoCapital < saldo` lanza error, salvo `permitirMenor: true` (descuenta `nuevoCapital`, entrega 0 y deja `saldoRestante`).
Ejemplo: saldo 30.000, nuevo capital 100.000 → descuenta 30.000, entrega 70.000.
