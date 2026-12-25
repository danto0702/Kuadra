# Mapa y orden de ruta (etapa 6)

## Reglas
- **Paradas de hoy:** clientes por cobrar hoy o ya cobrados hoy en la calle, más los incluidos y menos los excluidos a mano. La selección vale solo para su fecha.
- **Orden:** se guarda por ruta. Las paradas que no estaban en el orden van al final. En "Ruta" se alterna entre "Mi orden" y "Más mora primero" (se recuerda en el teléfono).
- **Reordenar:** botones subir y bajar, numerar tocando los pines u "Ordenar por cercanía" (vecino más cercano y 2-opt), que se puede deshacer. Sin punto de partida, el recorrido empieza en la parada 1.
- **Ubicaciones:** el cobrador solo puede fijar la que falta; cambiarla es de administradores y supervisores, porque la alerta "lejos" depende de ella. Queda auditado sin copiar las coordenadas.
- **Sin señal:** se reordena y ubica igual; se envía al volver. Gana el cambio más reciente.

## Límites
- **No se dibuja una línea entre las paradas** ni un total de kilómetros: serían rectas que atraviesan manzanas. El orden por cercanía sí compara distancias **en línea recta**: no hay calles, tiempos ni promesa de ahorro. El orden por cercanía es una aproximación, no el óptimo garantizado.
- Sin mapa de fondo (sin señal y sin caché, o proveedor bloqueado) se ven pines y lista sobre fondo neutro. Solo queda en caché lo que ya se miró (hasta 600 archivos, 30 días); no se precargan zonas. La caché solo cubre `tiles.openfreemap.org`.
- "Último en escribir gana" usa el reloj del teléfono (recortado a la hora del servidor).
- Un dispositivo sin WebGL no dibuja el mapa; la lista sigue completa.
- Aplica la migración `20261222000900` antes de publicar la app. Mientras no esté, los cambios del mapa quedan en cola.
- Fuera de alcance (fase 2): trazado por calles, geocercas nuevas y seguimiento en vivo del cobrador.

## Privacidad
El mapa de fondo es de OpenFreeMap (datos de OpenStreetMap). El proveedor recibe la IP del dispositivo y la zona que se está mirando; **no** recibe nombres, deudas ni la lista de paradas. "Cómo llegar" abre Google Maps o Waze con las coordenadas del destino, solo cuando la persona lo toca.

## Configuración
`VITE_MAPA_ESTILO` cambia el estilo del mapa (por defecto `https://tiles.openfreemap.org/styles/positron`). La atribución que se muestra es la de OpenFreeMap: ajústala si cambias de proveedor.

## Pendiente: recorrido por calles y orden óptimo
Pedido por el dueño y **aplazado hasta que Kuadra esté facturando**, porque suma un costo mensual en Railway (estimado sin medir: US$3 a 8). No crear el servicio sin su autorización.

- **Qué se quiere:** la línea sigue las vías y respeta los sentidos, con kilómetros y tiempo; nunca rectas. El orden óptimo se calcula solo; si el cobrador lo cambia a mano se respeta y puede volver al óptimo. Solo cuentan las paradas que faltan, desde donde está el cobrador. Moto (por defecto), carro o a pie.
- **Sin señal:** se usa el último recorrido guardado; si no hay, paradas sin línea.
- **Servicio:** Valhalla propio con el mapa de Colombia de OpenStreetMap (`download.geofabrik.de`), detrás de una puerta que valida la sesión, limita el uso y nunca registra coordenadas. Así las ubicaciones de los clientes no van a terceros. El mapa se construye en Railway: desde el entorno de desarrollo la descarga no completó.
- **Cálculo:** matriz de tiempos por calle, asimétrica. Hasta 12 paradas, óptimo exacto; con más, heurística (sin prometer el mejor). No incluye tráfico en vivo.
- **Pasos:** cálculo en `packages/dominio`, servicio, conexión del mapa, ayuda y política de datos, medición del costo real.
