/* Kuadra de PascalIA · capa legal común (adaptada de pascalia-web/legal.js, ver CUMPLIMIENTO.md).
   - Enlace "Saltar al contenido" y franja legal en las páginas con <main>.
     La app ya trae los suyos: <body data-sin-franja-legal> oculta la franja, nunca el aviso.
   - Aviso de cookies con opciones del mismo peso (Aceptar / Rechazar / Configurar). En la app va
     en el flujo de la página, arriba, para no tapar la barra inferior ni el teclado del PIN.
   - API window.PascaliaConsent para condicionar cualquier script opcional futuro:
       PascaliaConsent.permitido("analitica") -> true/false
       PascaliaConsent.alCambiar(fn)
   Hoy Kuadra solo usa almacenamiento necesario: no hay analítica ni publicidad. */
(function () {
  "use strict";
  var CLAVE = "pascalia_consentimiento", VERSION = 1;
  var CATS = [
    { id: "necesarias", nombre: "Necesarias", fija: true, txt: "Recuerdan esta elección, tu sesión, los datos de la ruta para trabajar sin señal y los ajustes que eliges. Sin ellas Kuadra no funciona." },
    { id: "preferencias", nombre: "Preferencias", txt: "Ajustes opcionales. Hoy no hay ninguno; si los agregamos, solo se guardarán con tu permiso." },
    { id: "analitica", nombre: "Analítica", txt: "Medición anónima de visitas. Hoy no usamos ninguna; si la activamos, solo correrá con tu permiso." }
  ];
  var oyentes = [];
  function leer() { try { var v = JSON.parse(localStorage.getItem(CLAVE)); return v && v.v === VERSION ? v : null; } catch { return null; } }
  function guardar(sel) {
    var v = { v: VERSION, fecha: new Date().toISOString(), necesarias: true, preferencias: !!sel.preferencias, analitica: !!sel.analitica };
    try { localStorage.setItem(CLAVE, JSON.stringify(v)); } catch { /* sin almacenamiento o un oyente con fallo: se sigue */ }
    estado = v; oyentes.forEach(function (f) { try { f(v); } catch { /* sin almacenamiento o un oyente con fallo: se sigue */ } });
  }
  var estado = leer();
  window.PascaliaConsent = {
    permitido: function (cat) { return cat === "necesarias" || !!(estado && estado[cat]); },
    alCambiar: function (f) { oyentes.push(f); },
    abrir: function () { mostrar(true); }
  };

  var css = ".pl-skip{position:fixed;left:12px;top:-80px;z-index:10001;background:#1f1f1f;color:#f4f1ea;padding:12px 18px;border-radius:999px;font:600 15px/1.2 system-ui,sans-serif;text-decoration:none}.pl-skip:focus{top:12px}" +
    ".pl-legal{background:#1f1f1f;color:#f4f1ea;font:14px/1.6 system-ui,-apple-system,Segoe UI,sans-serif;padding:24px 16px;text-align:center}" +
    ".pl-legal nav{display:flex;flex-wrap:wrap;justify-content:center;gap:0 20px;margin-bottom:8px}" +
    ".pl-legal a,.pl-legal button{color:#f4f1ea;text-decoration:underline;background:none;border:0;font:inherit;cursor:pointer}.pl-legal nav a,.pl-legal nav button{display:inline-flex;align-items:center;min-height:48px;padding:0}" +
    ".pl-legal p{margin:4px auto;max-width:900px}.pl-legal :focus-visible{outline-color:#f4f1ea}" +
    ".pl-ck{position:fixed;left:16px;right:16px;bottom:16px;z-index:10000;max-width:560px;max-height:calc(100dvh - 32px);overflow:auto;margin:0 auto;background:#fff;color:#1f1f1f;border:2px solid #1f1f1f;border-radius:18px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:16px;font:15px/1.45 system-ui,-apple-system,Segoe UI,sans-serif}" +
    "body[data-sin-franja-legal] .pl-ck{position:static;max-height:none;margin:8px auto;width:calc(100% - 16px);box-shadow:none}" +
    ".pl-ck h2{font:700 17px/1.3 system-ui,sans-serif;margin:0 0 4px}.pl-ck p{margin:0 0 10px}.pl-ck a{color:inherit;text-underline-offset:3px}" +
    ".pl-ck .pl-row{display:flex;flex-wrap:wrap;gap:8px}.pl-ck button{flex:1 1 120px;min-height:48px;padding:0 10px;border-radius:999px;border:2px solid #1f1f1f;background:#fff;color:#1f1f1f;font:600 15px system-ui,sans-serif;cursor:pointer}" +
    ".pl-ck fieldset{border:0;padding:0;margin:0 0 12px;min-width:0}.pl-ck label{display:flex;gap:10px;align-items:flex-start;min-height:48px;margin:6px 0}.pl-ck label small{display:block;color:#4b4845}" +
    "@media (max-width:420px){.pl-ck button{flex-basis:100%}}" +
    ".pl-ck input{width:24px;height:24px;margin-top:2px;flex:none;accent-color:#1f1f1f}" +
    ".pl-ck :focus-visible{outline:3px solid #1f1f1f;outline-offset:2px;box-shadow:0 0 0 6px rgba(255,193,7,.65)}@media print{.pl-ck,.pl-skip{display:none}}";

  function el(h) { var d = document.createElement("div"); d.innerHTML = h; return d.firstElementChild; }
  var caja = null;
  function mostrar(detalle) {
    if (caja) caja.remove();
    var s = estado || {};
    // En la app va en el flujo de la página: no es un diálogo y no debe confundirse con sus hojas.
    var enApp = document.body.hasAttribute("data-sin-franja-legal");
    var opciones = detalle ? '<fieldset><legend class="pl-sr" style="position:absolute;left:-9999px">Categorías</legend>' + CATS.map(function (c) {
      return '<label><input type="checkbox" name="' + c.id + '"' + (c.fija || s[c.id] ? " checked" : "") + (c.fija ? " disabled" : "") + '><span><b>' + c.nombre + (c.fija ? " (siempre activas)" : "") + "</b><small>" + c.txt + "</small></span></label>";
    }).join("") + "</fieldset>" : "";
    caja = el('<section class="pl-ck" role="' + (enApp ? "region" : "dialog") + '" aria-labelledby="pl-ck-t" aria-live="polite"><h2 id="pl-ck-t">Cookies y almacenamiento</h2>' +
      "<p>Kuadra usa solo lo necesario para funcionar. Lo opcional queda apagado hasta que decidas. " +
      '<a href="/politica-de-cookies/">Política de cookies</a>.</p>' + opciones +
      '<div class="pl-row"><button type="button" data-a="rechazar">' + (enApp ? "Solo necesarias" : "Rechazar opcionales") + '</button>' +
      (detalle ? '<button type="button" data-a="guardar">Guardar selección</button>' : '<button type="button" data-a="config">Configurar</button>') +
      '<button type="button" data-a="aceptar">Aceptar todas</button></div></section>');
    caja.addEventListener("click", function (e) {
      var a = e.target.getAttribute && e.target.getAttribute("data-a"); if (!a) return;
      if (a === "config") return mostrar(true);
      if (a === "aceptar") guardar({ preferencias: true, analitica: true });
      if (a === "rechazar") guardar({});
      if (a === "guardar") guardar({ preferencias: caja.querySelector("[name=preferencias]").checked, analitica: caja.querySelector("[name=analitica]").checked });
      caja.remove(); caja = null;
    });
    if (enApp) document.body.insertBefore(caja, document.body.firstChild);
    else document.body.appendChild(caja);
    var f = caja.querySelector("button"); if (detalle && f) f.focus();
  }

  function iniciar() {
    var st = document.createElement("style"); st.textContent = css; document.head.appendChild(st);
    var destino = document.querySelector("main");
    if (destino && !document.body.hasAttribute("data-sin-franja-legal")) {
      if (!destino.id) destino.id = "contenido";
      if (!destino.hasAttribute("tabindex")) destino.setAttribute("tabindex", "-1");
      var sk = el('<a class="pl-skip" href="#' + destino.id + '">Saltar al contenido</a>');
      document.body.insertBefore(sk, document.body.firstChild);
    }
    if (!document.body.hasAttribute("data-sin-franja-legal")) {
      document.body.appendChild(el('<footer class="pl-legal" aria-label="Información legal"><nav aria-label="Documentos legales">' +
        '<a href="/politica-de-datos/">Privacidad y datos</a><a href="/terminos/">Términos y condiciones</a>' +
        '<a href="/reembolsos/">Reembolsos</a><a href="/politica-de-cookies/">Cookies</a>' +
        '<a href="/eliminar-mis-datos/">Eliminar mis datos</a><a href="/aviso-legal/">Aviso legal y créditos</a>' +
        '<button type="button" data-pl-cookies>Configurar cookies</button></nav>' +
        "<p>PascalIA · Responsable: Danilo Orlando Torrado Blanco, C.C. 1.090.453.097 · Calle 11 # 13-55, Ábrego, Norte de Santander, Colombia · " +
        '<a href="mailto:contacto@pascalia.lat">contacto@pascalia.lat</a> · WhatsApp <a href="https://wa.me/573123885012">+57 312 388 5012</a></p>' +
        "<p>Kuadra es un programa de computador: PascalIA no presta dinero ni cobra deudas. Para mayores de 18 años.</p></footer>"));
    }
    document.addEventListener("click", function (e) { if (e.target.closest && e.target.closest("[data-pl-cookies]")) { e.preventDefault(); mostrar(true); } });
    if (!estado) mostrar(false);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", iniciar); else iniciar();
})();
