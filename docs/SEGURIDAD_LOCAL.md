# Seguridad de los datos en el teléfono

Código: `apps/web/src/seguridad/` (`cripto.ts`, `cifradoLocal.ts`, `acceso.ts`).

## Qué se cifra

Todas las tablas de la base local (IndexedDB) salvo `sesion`: clientes, créditos, cuotas, plantillas, pagos, gastos, novedades, movimientos, cola de envíos, fotos pendientes, decisiones de verificación y `meta.valor`. Cada fila se cifra con XChaCha20-Poly1305 (`@noble/ciphers`), nonce aleatorio por fila y el nombre de la tabla autenticado. `sesion` guarda su propio sobre AES-GCM con los tokens.

## Qué queda en claro

- Llaves primarias y campos indexados: identificadores (UUID), `estado`, `tabla`, `clave` (`tabla:id`), `orden` (marca de tiempo), `path` de la foto (`empresa/tipo/id`) y las claves de `meta` (nombres como `contexto` u `org`). No llevan datos personales, pero sí permiten saber cuántos registros hay y en qué estado. No están autenticados: quien pueda escribir en la base podría cambiarlos sin que se note.
- En `sesion`: usuario, nombre y código de perfil (para la pantalla de bloqueo), sal, número de iteraciones, fecha de inicio e intentos fallidos.
- En `localStorage`: tema, orden de la ruta, opciones de la demostración, perfil de la cuenta abierta (`kuadra.perfil`, se borra al cerrarla) y quién ya vio el tutorial (`kuadra.tutorial`: UUID de perfil y rol). «Cerrar sesión y borrar» limpia la base local pero conserva estas preferencias. También quedan las guías terminadas (`kuadra.guias`: UUID de perfil, rol y guía; en la demostración `kuadra.demo.guias`) y que ya se mostró el saludo del asistente (`kuadra.pascalbot.globo`).
- El chat de ayuda (Pascalbot) no guarda ni envía lo que se escribe: vive en memoria y se borra al bloquear o cerrar sesión. Solo sale del teléfono si la persona toca «Escribir por WhatsApp», con las palabras de su duda que la ayuda reconoce (sin nombres, números ni correos).
- Caché del service worker: la app y las zonas del mapa que se hayan visto (pueden revelar por dónde se trabaja). No guarda respuestas de la API ni fotos.
- La memoria caché normal del navegador puede conservar las fotos de comprobantes que se abren en la bandeja o en caja.
- Los archivos que el usuario descarga o comparte (PDF, Excel, CSV).

## Ciclo de la llave

1. La llave de datos (DEK) se guarda envuelta por el PIN (PBKDF2-SHA256, 310.000 iteraciones) y, si se activa, por la huella o el rostro (WebAuthn PRF).
2. De ella sale con HKDF-SHA256 (`kuadra-base-local`) la llave de la base local; el PIN y la huella obtienen la misma. Nunca se guarda ni se escribe en consola.
3. Vive en memoria mientras la app está desbloqueada. Al bloquear (a mano o a los 5 minutos) primero se desmonta la pantalla, luego la llave se sobrescribe con ceros y se vacían las filas descifradas. Sin llave no se lee ni se escribe ningún registro.
4. Una sincronización cortada por el bloqueo se detiene y continúa al desbloquear.
5. Las bases creadas antes del cifrado se cifran en el primer desbloqueo, en una sola transacción.
6. Si otra pestaña cierra o cambia la sesión, esta suelta su llave y sus tokens y vuelve a la pantalla de entrada.

La caché de consultas de Dexie queda por debajo del cifrado y solo guarda filas cifradas.

## Límites

- **Un PIN de 6 dígitos se puede adivinar por fuerza bruta** si alguien copia los archivos del teléfono: hay un millón de combinaciones y PBKDF2 solo lo encarece. El borrado tras 5 intentos solo aplica dentro de la app.
- El bloqueo de pantalla y el cifrado del propio teléfono siguen siendo necesarios.
- Con la app abierta los datos están en memoria; un equipo comprometido o código malicioso en la página los puede leer. Los ceros sobre la llave no garantizan que el navegador no conserve copias internas.
- Lo que se guardó en claro antes del cifrado puede seguir en el disco hasta que el navegador compacte la base.
