# Asistente de ruta con voz

Tarjeta «Tu ruta ahora», arriba en «Ruta», **solo para el rol cobrador**. Código: `apps/web/src/componentes/asistente/`, `datos/asistente.ts`, `datos/voz/`.

## Visitas y tiempo

- Visitas de hoy = `paradasDeHoy`. Hecha = cobro en la calle vigente o novedad registrada hoy en ese teléfono. El pago de oficina no es visita.
- Meta: `organizaciones.config.minutos_por_visita` (1–240) y, por ruta, `minutos_por_visita_rutas`. Sin migración: viaja en `descargar_ruta` y queda en el teléfono.
- Ritmo: primera gestión de cada cliente; intervalos entre 2 y 45 minutos. Con 3 o más: `(meta×3 + mediana×n) / (3 + n)`; sin meta, la mediana. Se redondea a 5 minutos. No se promete tiempo de desplazamiento.

## Voz

- Reconocimiento del propio teléfono (`SpeechRecognition`, `es-CO`), una frase por toque. El navegador puede enviar el audio a Google o Apple; Kuadra no lo recibe ni lo guarda. Aviso previo y alternativa escrita siempre.
- Se suelta el micrófono al cerrar, bloquear u ocultar la app; topes de 12 s de escucha y 30 s en total.
- Respuesta hablada (`speechSynthesis`): solo visitas, tiempo y próximo cliente; nunca valores, saldos ni mora. Se silencia.
- `deploy/Caddyfile`: `Permissions-Policy: microphone=(self)`.

## Qué frases entiende (`datos/voz/interpretar.ts`)

| Frase | Resultado |
|---|---|
| «La señora Ana Díaz pagó 5.000», «don José abonó 20 mil por Nequi» | Cobro (digital: cuenta, referencia y foto según las reglas) |
| «no estaba», «local cerrado», «viajó» | Novedad |
| «paga el viernes», «va a pagar mañana», «paga el 30» | Promesa con fecha de Bogotá |
| «no pagó» | Novedad «Otro» |
| «gasté 10.000 en gasolina» | Gasto |

Con negación, futuro, condicional o algo contado («dice que pagó») **nunca** hay cobro. Dos valores o una corrección: pregunta. Clientes parecidos u homónimos: lista para tocar. «Pagó ayer»: avisa que el cobro queda con fecha de hoy y pide confirmarlo.

Nada se guarda solo por voz: siempre abre `HojaCobro`, `HojaNovedad` o `FormGasto` con los datos llenos y todas sus reglas.
