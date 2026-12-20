# Especificaciones Maestras del Aplicativo de Seguimiento a Cobranzas
**Estándar de Producto, Arquitectura Funcional y Requisitos Técnicos**

---

## 1. Visión del Producto y Propuesta de Valor

Un software de seguimiento a cobranzas de clase mundial no es simplemente una libreta digital de cuotas; es un **sistema operativo financiero y logístico en tiempo real** que conecta la operación en calle con el control administrativo y bancario.

Para superar a las plataformas tradicionales del mercado, el aplicativo debe cimentarse sobre **cinco pilares estructurales**:

1. **Operación *Offline-First* Real:** El cobrador debe poder trabajar la jornada completa sin señal de internet (zonas rurales, interiores o baja cobertura) sin bloqueos, con sincronización automática e idempotente al recuperar conectividad.
2. **Libro Mayor Inmutable Separado del Plan de Pagos:** Separación estricta entre lo pactado (calendario de cuotas) y lo ocurrido (movimientos reales de dinero), prohibiendo el borrado de registros financieros y garantizando trazabilidad total.
3. **Conciliación Híbrida Nativa (Efectivo + Pagos Digitales):** Separación automática entre el efectivo físico en poder del cobrador y los recaudos digitales (billeteras, transferencias y llaves interoperables como Bre-B), con controles antifraude contra comprobantes falsos o duplicados.
4. **Inteligencia Geográfica y Optimización de Rutas:** Planificación visual en mapa, cálculo de la secuencia más eficiente de visitas y validación geográfica de la gestión en campo.
5. **Experiencia Multiplataforma sin Fricción:** Acceso nativo o instalable tanto en Android como en iOS y escritorio, con cifrado de datos de extremo a extremo y propiedad garantizada de la información para la empresa cliente.

---

## 2. Arquitectura de Roles y Control de Acceso (RBAC)

El sistema debe operar bajo un modelo **Multi-Tenant** (aislamiento estricto de datos por empresa/organización) y permisos granulares por rol:

| Rol | Alcance Operativo | Capacidades Principales | Restricciones Clave |
| :--- | :--- | :--- | :--- |
| **SuperAdmin (Operador SaaS)** | Plataforma global | Gestión de suscripciones, planes, activación/suspensión de cuentas, métricas técnicas y soporte. | Sin acceso al detalle financiero privado de las carteras sin autorización explícita de soporte. |
| **Administrador / Dueño** | Toda su organización | Configuración de reglas de negocio, creación de rutas, aprobación de cupos/gastos, validación bancaria, arqueo final y exportación total. | Ninguna dentro de su organización; toda acción crítica queda en auditoría. |
| **Supervisor de Zona** | Rutas asignadas | Monitoreo en vivo de cobradores, alertas de irregularidades, aprobación de excepciones dentro de su tope y apoyo en cierres. | No puede modificar políticas globales ni eliminar usuarios administradores. |
| **Cobrador / Vendedor en Campo** | Únicamente su ruta y jornada activa | Consulta de clientes asignados, registro de cobros (efectivo/digital/mixto), gastos, nuevos clientes/ventas (según permiso) y precierre diario. | No puede ver otras rutas, no puede borrar pagos y solo puede anular errores dentro de una ventana corta de tiempo. |
| **Bodeguero / Despachador** *(Opcional)* | Inventario y entregas | Control de stock, asignación de mercancía a rutas de venta a crédito y devoluciones. | Sin acceso a cierres de caja ni saldos consolidados de cartera. |
| **Cliente Final** *(Portal / Consulta)* | Solo sus propios créditos | Consulta de saldo, historial de abonos, descarga de paz y salvo y botón de pago en línea. | Acceso solo lectura vía enlace autenticado o consulta controlada. |

---

## 3. Especificaciones Funcionales por Módulo

### Módulo A: Gestión de Clientes y CRM de Campo
* **Ficha enriquecida de cliente:** Nombre completo, **apodo o nombre del negocio** (prioritario para búsqueda rápida en calle), documento de identidad, teléfonos con botón directo a WhatsApp/llamada, dirección escrita y **coordenadas GPS exactas**.
* **Soporte documental y visual:** Captura de foto de fachada (clave para relevos de cobradores), foto del documento de identidad, firma digital de aceptación y datos de codeudores o referencias personales.
* **Perfil crediticio y *Scoring* interno:** Calificación automática del cliente según su puntualidad histórica (ej.: A-Excelente, B-Regular, C-Riesgo, D-Bloqueado), cupo máximo de crédito asignado y alertas de bloqueo o lista negra compartida internamente entre rutas de la misma empresa.
* **Bitácora de novedades:** Registro de gestiones sin recaudo (*"No se encontró"*, *"Local cerrado"*, *"Promesa de pago para fecha X"*, *"Viajó"*) con sello de hora y ubicación GPS.

---

### Módulo B: Motor de Créditos, Ventas a Crédito y Cartera
* **Soporte dual de operación:** Capacidad para gestionar tanto **ventas de mercancía a crédito** (con catálogo de productos, precios, cuota inicial e inventario por bodega/ruta) como **créditos/financiamiento directo**.
* **Parametrización flexible de condiciones:**
  * Frecuencias: diaria, semanal, quincenal, mensual o personalizada (cada $k$ días).
  * Modalidades de cálculo: tasa fija sobre capital, interés sobre saldo insoluto, cuota fija o abono libre con fecha límite.
  * **Calendario inteligente:** Exclusión automática de domingos y días festivos oficiales (configurable por país/región) para no generar mora injustificada.
* **Motor de asignación de abonos (FIFO):**
  * **Abonos parciales:** Si el cliente paga menos del valor de la cuota, el sistema aplica el abono a la cuota más antigua pendiente dejándola en estado *Parcial* y reflejando el saldo exacto restante.
  * **Pagos adelantados o múltiples cuotas:** Un abono superior a la cuota cubre automáticamente el remanente de la cuota vigente y distribuye el excedente en orden cronológico a las cuotas siguientes.
* **Renovaciones y refinanciaciones trazables:** Flujo en pocos toques para renovar un crédito activo descontando el saldo pendiente, vinculando el nuevo contrato al anterior (`refinanced_from_id`) para mantener el historial limpio.
* **Gestión de acuerdos y mora:** Configuración de días de gracia, reglas opcionales de interés moratorio, reprogramación de cuotas con aprobación administrativa y generación automática de **Paz y Salvo** al llegar el saldo a cero.

---

### Módulo C: Cobranza en Campo y Pagos Híbridos
* **Flujo ultrarrápido de cobro:** Registrar un pago estándar en efectivo debe tomar **máximo 2 a 3 toques** desde la lista principal de ruta.
* **Soporte nativo para Pagos Mixtos:** Permite recibir en una sola visita una parte en efectivo y otra por transferencia digital (ej.: efectivo + Nequi o llave Bre-B). Internamente el sistema agrupa ambos movimientos bajo un mismo identificador (`payment_group_id`), permitiendo auditar o revertir la parte digital sin alterar el efectivo recibido.
* **Control de cuenta destino:** Cuando el abono incluye medio digital, el cobrador selecciona obligatoriamente si el dinero ingresó a la **Cuenta Oficial del Negocio** o a la **Cuenta Personal del Cobrador** (en cuyo caso se suma automáticamente a su responsabilidad de entrega en el cierre).
* **Visor de QR y Llaves Oficiales:** Botón directo en la pantalla de cobro que despliega el código QR oficial del negocio y la llave interoperable (Bre-B / Nequi / Daviplata) en pantalla completa para que el cliente escanee sin errores ni desvíos a cuentas personales.
* **Comprobantes multicanal:**
  * **WhatsApp en 1 toque:** Mensaje estructurado con detalle del abono (desglosando efectivo y digital), referencia, estado de validación y nuevo saldo.
  * **Recibo PDF:** Descargable y compartible.
  * **Impresión térmica Bluetooth:** Compatibilidad con impresoras portátiles de 58 mm y 80 mm (ESC/POS).
* **Evolución de pagos integrados (Fase avanzada):**
  * Generación de **QR dinámico o Links de pago** conectados vía *webhooks* para conciliación automática en tiempo real.
  * Módulo opcional de **SoftPOS (Tap to Pay / NFC)** mediante SDK certificado (PCI MPoC) para comercios formales que deseen aceptar tarjetas débito/crédito sin contacto en Android.

---

### Módulo D: Conciliación Bancaria y Bandeja Antifraude (*Triage*)
* **Flujo de doble estado:** Los pagos digitales registrados manualmente en campo descuentan temporalmente la cuota del cliente para no frenar la ruta, pero ingresan en estado **`Por Verificar`** hasta que el administrador confirme el abono en su banco.
* **Bloqueo automático de referencias duplicadas:** Índice único por organización sobre el código de referencia/comprobante para impedir que se reciclen pantallazos antiguos o ya utilizados en otra ruta.
* **Bandeja de verificación de alta velocidad (*Triage*):**
  * Vista dividida (50/50): comprobante visual con lupa y rotación a la izquierda; datos clave, alertas de riesgo y botones de decisión a la derecha.
  * Atajos de teclado (ej.: aprobar / rechazar y avanzar automáticamente al siguiente comprobante) para validar decenas de pagos en menos de un minuto.
* **Reversión quirúrgica por fraude o error:** Al rechazar un comprobante con motivo obligatorio (*"No ingresó al banco"*, *"Comprobante adulterado"*, *"Monto incorrecto"*), el sistema revierte automáticamente únicamente ese abono en el plan de cuotas, restaura la deuda del cliente y registra la alerta en auditoría.
* **Registro directo desde oficina:** Permite al administrador asentar pagos recibidos directamente por WhatsApp o banco; el cliente se marca inmediatamente como **Cobrado** en el celular del cobrador para evitar visitas innecesarias.

---

### Módulo E: Cierre de Caja Diario, Gastos y Controles Antifraude
* **Ecuación automática de caja física:** El sistema calcula en vivo el efectivo exacto que debe entregar cada cobrador excluyendo las transferencias directas al negocio:

$$\text{Efectivo Esperado} = B_0 + I_{\text{base}} + R_{\text{efectivo}} + D_{\text{cobrador}} - C_{\text{efectivo}} - G_{\text{aprobados}} - E_{\text{parciales}}$$

Donde:
* $B_0$: Base inicial entregada al iniciar la jornada.
* $I_{\text{base}}$: Inyecciones adicionales de efectivo durante el día.
* $R_{\text{efectivo}}$: Total de cobros recibidos en billetes/monedas.
* $D_{\text{cobrador}}$: Transferencias digitales que el cliente envió a la cuenta personal del cobrador.
* $C_{\text{efectivo}}$: Nuevos créditos desembolsados en efectivo durante la ruta.
* $G_{\text{aprobados}}$: Gastos operativos en ruta aprobados (gasolina, peajes, alimentación, mantenimiento).
* $E_{\text{parciales}}$: Entregas o retiros de efectivo a mitad de jornada.

* **Cálculo de diferencia en arqueo:**

$$\text{Diferencia} = \text{Efectivo Contado} - \text{Efectivo Esperado}$$

Un valor negativo ($\text{Diferencia} < 0$) indica faltante y exige clasificar su tratamiento (descuento al cobrador o novedad justificada); un valor igual a cero ($\text{Diferencia} = 0$) certifica caja cuadrada.

* **Control de gastos y llaves automáticas:** Topes configurables por ruta tanto para gastos diarios como para montos máximos de nuevos créditos. Si un gasto supera el tope, solicita aprobación remota del administrador/supervisor y exige fotografía del recibo.
* **Arqueo ciego opcional:** Opción configurable para que el cobrador digite cuánto efectivo entrega sin ver previamente el monto esperado por el sistema, fortaleciendo el control interno.
* **Fondo de reserva separado:** Gestión independiente de fondos de ahorro, capital de reserva o aportes de socios separados del flujo diario de caja de las rutas.
* **Bloqueo de jornada y prohibición de borrados:** Una vez auditado y cerrado el día, los registros se congelan de forma inmutable. Ningún movimiento financiero se elimina (`DELETE` prohibido); las correcciones solo ocurren vía anulación con motivo y registro en `audit_logs`.
* **Ventana restringida de anulación en campo:** El cobrador solo puede anular un pago en efectivo durante los primeros minutos tras registrarlo (ej.: 10 minutos) y antes del cierre; después solo el administrador tiene permiso.

---

### Módulo F: Geolocalización, Planificación y Ruta Óptima (Mapas)
* **Definición visual de paradas:** Selección de los clientes a visitar hoy desde lista o agregando nuevos puntos directamente sobre el mapa interactivo, con configuración del punto de partida (Oficina/Base) y opción de circuito cerrado (volver a la base).
* **Algoritmo de optimización de ruta:** Cálculo automático de la secuencia más eficiente de visitas mediante heurística del problema del viajante (**TSP: Vecino Más Cercano + mejora local 2-Opt**), reduciendo kilómetros recorridos, consumo de combustible y tiempo en calle.
* **Trazado vial con respaldo *offline*:** Visualización de la ruta real por calles cuando hay conectividad y respaldo automático a líneas de distancia estimada si se pierde la señal.
* **Sincronización con lista y GPS externo:** El orden optimizado en el mapa reordena automáticamente la lista de cobro del día y ofrece navegación punto a punto en Google Maps o Waze.
* **Auditoría geográfica (Geocercas):** Registro silencioso de la coordenada GPS y la diferencia entre la hora de cobro en el teléfono (`client_created_at`) y la hora de sincronización (`synced_at`), generando alertas automáticas si un cobrador registra pagos lejos de la ubicación del cliente o en lote fuera del horario laboral.

---

### Módulo G: Automatización y Cobranza Preventiva
* **Recordatorios programados:** Envío automatizado o asistido (WhatsApp / SMS / Push) de avisos preventivos antes del vencimiento de la cuota y mensajes de seguimiento escalonado según días de mora.
* **Alertas en tiempo real para supervisores:** Notificaciones inmediatas ante eventos críticos: intento de comprobante duplicado, gasto fuera de tope, solicitud de ampliación de cupo, inicio tardío de ruta, cobro fuera de geocerca o cierre con faltante.

---

### Módulo H: Analítica, KPIs Gerenciales y Nómina
El panel administrativo debe calcular en tiempo real los indicadores clave de salud de cartera:

* **Efectividad de Recaudo:**

$$\text{Efectividad de Recaudo} = \frac{\text{Total Recaudado en el Periodo}}{\text{Total Esperado en Cuotas del Periodo}} \times 100$$

* **Cartera en Riesgo ($\text{PAR}_n$, ej. $\text{PAR}_7$ o $\text{PAR}_{30}$):**

$$\text{PAR}_{n} = \frac{\text{Saldo de Capital de Créditos con Mora} > n \text{ días}}{\text{Saldo Total de Cartera Activa}} \times 100$$

* **Envejecimiento de Cartera (*Aging*):** Distribución de saldos por rangos de mora (al día, 1 a 7 días, 8 a 15 días, 16 a 30 días, más de 30 días).
* **Rentabilidad Operativa por Ruta:** Ingresos financieros recaudados menos gastos operativos, comisiones bancarias y provisión de cartera incobrable.
* **Liquidación de Comisiones y Nómina:** Cálculo automático de salario base más comisiones por recaudo efectivo, bonos por cumplimiento de meta de efectividad y deducciones por faltantes de caja aprobados.
* **Exportación sin secuestro de datos:** Descarga inmediata en Excel, CSV y PDF de cartera completa, movimientos, cierres diarios y estados de cuenta en cualquier momento.

---

## 4. Especificaciones Técnicas y Requisitos No Funcionales (RNF)

### 4.1. Arquitectura *Offline-First* y Sincronización
* **Identificadores generados en el cliente:** Uso obligatorio de `UUID v4` creados en el dispositivo móvil para clientes, créditos, pagos y gastos, garantizando idempotencia (`ON CONFLICT DO NOTHING`) y cero duplicados ante reintentos de red.
* **Almacenamiento local estructurado:** Persistencia local mediante **IndexedDB** (en PWA) o **SQLite** (en app híbrida/nativa) con cola de mutaciones (*Outbox Queue*).
* **Sincronización en dos fases:**
  1. *Fase 1 (Prioritaria):* Envío de cargas livianas JSON (cobros, abonos, gastos) para actualizar saldos y cajas al instante con consumo mínimo de datos móviles.
  2. *Fase 2 (Segundo plano):* Compresión de imágenes en el dispositivo (formato **WebP**, tamaño objetivo $\le 150\text{ KB}$) y subida asíncrona al almacenamiento en la nube.

### 4.2. Seguridad, Privacidad y Cumplimiento Legal
* **Cifrado obligatorio:** Tránsito protegido mediante **TLS 1.3 (HTTPS)** y datos sensibles cifrados en reposo (**AES-256**), superando las vulnerabilidades comunes del sector.
* **Aislamiento de datos (*Row Level Security*):** Reglas a nivel de motor de base de datos que impiden cualquier fuga de información entre organizaciones distintas o entre rutas no autorizadas.
* **Control de sesiones y dispositivos:** Cierre remoto de sesión ante pérdida o robo del celular del cobrador y bloqueo por inactividad con PIN o biometría.
* **Cumplimiento normativo (Colombia / Latam):** Alineación con políticas de protección de datos personales (**Ley 1581 de 2012 — Habeas Data**), términos de uso claros delimitando que la plataforma es un software de gestión tecnológica y respaldos automáticos diarios (*Point-in-Time Recovery*).

### 4.3. Rendimiento y Experiencia de Usuario (UX de Campo)
* **Diseño ergonómico en calle:** Interfaz optimizada para uso con una sola mano (pulgar), objetivos táctiles mínimos de $48 \times 48\text{ px}$ y paleta de **alto contraste** legible bajo luz solar directa.
* **Velocidad de respuesta:** Búsquedas locales instantáneas ($< 100\text{ ms}$) sobre listas de hasta $1.000$ clientes por ruta sin depender de consultas al servidor.
* **Despliegue sin fricción:** Distribución vía **PWA instalable** (compatible con Android y iOS sin alertas de APK externas) y capacidad de empaquetado híbrido/nativo para publicación oficial en Google Play y App Store cuando se requiera acceso nativo a Bluetooth térmico o SoftPOS.

---

## 5. Modelo de Datos Conceptual (Entidades Nucleares)

Para garantizar integridad financiera y escalabilidad, la base de datos relacional debe estructurarse en cuatro capas desacopladas:

1. **Capa Organizacional:** `organizations`, `profiles`, `routes`, `customers`, `customer_notes`.
2. **Capa Contractual:** `products` *(opcional)*, `credits`, `installments`.
3. **Capa Transaccional (Libro Mayor):** `payments` *(con `payment_group_id`, `payment_method`, `destination_account`, `verification_status` y `reference_code` único)*, `payment_allocations` *(tabla puente que resuelve abonos parciales y anulaciones exactas)*.
4. **Capa de Caja y Auditoría:** `daily_cash_sessions`, `expenses`, `cash_transfers`, `audit_logs`.

---

## 6. Hoja de Ruta Sugerida (MVP a Plataforma Enterprise)

| Fase | Objetivo Estratégico | Alcance Recomendado |
| :--- | :--- | :--- |
| **Fase 1: MVP Comercial** *(Lanzamiento rápido)* | Resolver el dolor diario de cobro, conciliación híbrida y cierre en menos de 2 minutos. | PWA *offline-first* (Android/iOS/Web), gestión de rutas y clientes, créditos con abonos parciales FIFO, pagos efectivo/digital/mixtos, bandeja Triage anti-duplicados, cierre de caja automático, recibos WhatsApp, mapa con optimizador TSP y auditoría inmutable. |
| **Fase 2: Crecimiento y Retención** | Aumentar control operativo y cubrir necesidades de comercios medianos. | Empaquetado oficial en Google Play/App Store (impresora térmica Bluetooth 58/80 mm), módulo de inventario/ventas a crédito, llaves automáticas de aprobación, alertas por geocerca, exportación avanzada y liquidación de comisiones/nómina. |
| **Fase 3: Escala y Automatización (*Enterprise*)** | Eliminar intervención manual en recaudo bancario y abrir cuentas corporativas. | Integración vía *webhooks* con pasarelas de QR dinámico / Bre-B empresarial y links de pago, recordatorios automáticos por WhatsApp Business API, portal de autogestión para clientes finales, multimoneda/multi-sucursal y módulo opcional SoftPOS NFC. |

---

## 7. Checklist de Validación de Calidad ("Estándar Oro")

Antes de liberar el aplicativo a producción, debe aprobar estos **10 criterios no negociables**:

- [ ] Un cobrador puede registrar un pago estándar en **3 toques o menos**.
- [ ] El aplicativo permite cobrar, crear clientes y registrar gastos **sin conexión a internet** y sincroniza sin duplicar movimientos.
- [ ] Un pago mixto (efectivo + transferencia) se registra en una sola operación y permite rechazar solo la parte digital sin alterar la caja física.
- [ ] El sistema bloquea automáticamente cualquier número de referencia digital ya registrado previamente.
- [ ] El cierre de caja excluye automáticamente las transferencias directas al negocio y suma las recibidas en la cuenta personal del cobrador.
- [ ] Ningún registro financiero puede ser borrado de la base de datos; toda reversión genera rastro de auditoría.
- [ ] El optimizador de mapa recalcula la secuencia más corta de visitas y actualiza automáticamente el orden en la lista del cobrador.
- [ ] Todos los datos viajan y se almacenan cifrados, con aislamiento estricto entre empresas.
- [ ] El administrador puede completar la verificación de transferencias y el arqueo de una ruta en **menos de 2 minutos**.
- [ ] El cliente puede exportar toda su cartera e historial en Excel/CSV en cualquier momento.