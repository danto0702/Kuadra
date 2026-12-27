# Kuadra — Sistema de diseño

Identidad PascaliA, familia **corporativa** (hermana de CuentaFacil): Bricolage Grotesque (títulos, cifras) + Geist (texto). Nunca mezclar con Montserrat/Inter.

El nombre se escribe **PascaliA** (manual 2027). Las migraciones ya aplicadas conservan la grafía anterior y no se editan.

Fuentes autoalojadas con `@fontsource-variable/bricolage-grotesque` y `@fontsource-variable/geist` (la PWA debe funcionar sin red; licencia OFL, registrar en aviso legal).

## Tokens (CSS custom properties)

| Token | Valor | Uso |
|---|---|---|
| `--bg` | #FFFDF7 | fondo de página cálido |
| `--paper` | #FFFFFF | tarjetas |
| `--line` | #ECE4CC | bordes finos |
| `--line-2` | #E2DED3 | separadores |
| `--yellow` | #FFC107 | acción principal, seleccionado, marcador |
| `--amber-deep` | #F2B300 | hover/pressed del amarillo |
| `--amber-ink` | #7D5B00 | texto ámbar sobre claro (AA) |
| `--amber-soft` | #FFF1C2 | fondos de aviso suaves |
| `--ink` / `--night` | #1F1F1F | texto, barra oscura |
| `--night-2` | #2A2927 | superficie oscura secundaria |
| `--on-night` | #F4F1EA | texto sobre oscuro |
| `--muted` | #5A5754 | texto secundario (AA sobre `--bg`) |
| `--ok` | #1B7A3D | cobrado / cuadrado |
| `--warn` | #8A5A00 | por verificar |
| `--danger` | #B3261E | mora / faltante / rechazo |
| `--radius-card` | 22px | contenedores |
| `--radius-pill` | 999px | botones |
| `--shadow` | 0 24px 60px -28px rgba(31,31,31,.35) | elevación suave |

Estados de dinero siempre con color **y** texto/icono (nunca solo color).

## Reglas

- Grafito sobre amarillo; nunca texto blanco sobre amarillo.
- El amarillo significa "actuar": botones primarios, selección, marcador. No como fondo de secciones grandes.
- Contenedores blancos con borde de 1px + sombra suave; sin bordes gruesos.
- Iconos solo del sprite `/iconos.svg` (`<svg><use href="/iconos.svg#money"/></svg>`); nada de emoji.
- Logo de Kuadra solo desde `/logo/` con el componente `Logo`, sin redibujar: `kuadra` (fondo claro), `kuadra-oscuro` (grafito) y `-completo` con «de PascaliA», solo de 72 px de alto o más. El círculo son cuotas: seis pagadas y dos pendientes. Nunca sobre amarillo. Los PNG de la app se generan con `npm run icons -w apps/web` desde `icono.svg` e `icono-lleno.svg`.
- Objetivos táctiles ≥48×48 px; acciones principales en la zona del pulgar (barra inferior en móvil).
- Cifras con `font-variant-numeric: tabular-nums`, formato `$ 1.250.000` (es-CO, sin decimales).
- Modo "sol": tema de alto contraste opcional (fondo blanco puro, texto #000, bordes 2px) para calle.
- `prefers-reduced-motion` respetado; foco visible con anillo de 3px grafito + halo amarillo.
- Móvil: barra inferior de navegación. ≥1024px: barra lateral + contenido en cuadrícula.
- Voz: español de Colombia, tuteo, cordial y directo. Prometer solo lo que existe; lo planeado se marca como planeado. Demo con datos marcados como ficticios.

## Entrada y tutorial

- Todo entra por `/`. Siempre abre en la bienvenida con selector de perfil (dueño o administrador, supervisor, cobrador, sin cuenta). Si el dispositivo ya tiene una cuenta, ofrece «Continuar como…» (PIN) y, para otra cuenta, confirma antes de borrar. El bloqueo por inactividad y las direcciones internas van directo al PIN. El rol lo da el servidor. `?correo=1` equivale a elegir dueño; la demostración tiene su propio selector (`/?demo=1`): se entra sin PIN y lo registrado en un perfil se ve en los otros hasta recargar. Con `&rol=` el perfil queda fijo (pruebas).
- Tutorial del primer ingreso por persona y rol en cada dispositivo, y en la demostración cada vez que se elige perfil (versión propia: `pasosDemo`), repetible en Más. Pasos como datos en `componentes/tutorial/pasos.ts`; resalta el enlace con `data-tour`. Al cambiar la interfaz, revisar sus textos.

## Ayuda

- Pascalbot: botón circular de 60 px con borde amarillo, permanente en la app, la entrada y `/planes` (no en `/plataforma`). Va sobre la barra inferior y debajo de hojas (z 60) y tutorial (80); en acceso y PIN, en celular, sube arriba a la derecha para no tapar el teclado. Todo contenido deja espacio inferior para él. Poses: saluda, explica, piensa (no sabe o duda) y listo.
- No usa IA ni servidor: busca en la base local (`apps/web/src/ayuda/`), sin señal. Si no está seguro pregunta «¿Te refieres a…?»; si no sabe, lo dice y ofrece las preguntas, WhatsApp y correo. Sin sesión solo responde lo marcado `publico`.
- Centro de ayuda en `/ayuda` (desde «Más» y el menú de PC): buscador, guías con progreso y preguntas por tema. `?a=id` abre una.
- Guías: datos en `ayuda/guias.ts`, usan el mismo componente del tutorial; navegan y resaltan `data-tour`, no pulsan botones. Al cambiar una pantalla, revisar sus anclas, sus artículos y el orden de las preguntas sugeridas (`temaDe`).
