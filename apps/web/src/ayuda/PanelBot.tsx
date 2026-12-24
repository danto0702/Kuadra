/** La conversación con Pascalbot. No envía ni guarda lo que se escribe. */
import { useEffect, useId, useRef, useState } from 'react';
import type { Dispatch, FormEvent, KeyboardEvent, SetStateAction } from 'react';
import { useEscritorio } from '../app/useEscritorio';
import type { Rol } from '../datos/tipos';
import { Boton, Icono } from '../ui';
import { buscar, visiblesPara } from './buscar';
import { useContenido } from './contexto';
import type { Contenido } from './contexto';
import { CORREO, enlaceContacto, responder, sugeridas } from './conversacion';
import type { Mensaje, Pose, Respuesta } from './conversacion';
import { CuerpoArticulo } from './RespuestaArticulo';
import type { Articulo, RolAyuda } from './tipos';
import './respuesta.css';
import './panel.css';

const NOMBRE_ROL: Record<Rol, string> = {
  admin: 'dueño o administrador',
  supervisor: 'supervisor',
  cobrador: 'cobrador',
  bodeguero: 'bodeguero',
};

export interface PanelBotProps {
  mensajes: Mensaje[];
  setMensajes: Dispatch<SetStateAction<Mensaje[]>>;
  rol: Rol | null;
  ruta: string;
  onCerrar(): void;
  onIr(ruta: string): void;
  onGuia?(id: string): void;
}

const ENFOCABLES = 'a[href], button:not([disabled]), input:not([disabled]), summary';

export function PanelBot(props: PanelBotProps) {
  const { mensajes, rol, onCerrar } = props;
  const escritorio = useEscritorio();
  const { contenido, error, reintentar } = useContenido();
  const idTitulo = useId();
  const caja = useRef<HTMLDivElement>(null);
  const campo = useRef<HTMLInputElement>(null);
  const registro = useRef<HTMLDivElement>(null);
  const [texto, setTexto] = useState('');

  // En el celular no se abre el teclado solo: primero se ven las preguntas sugeridas.
  const listo = !!contenido;
  useEffect(() => {
    ((escritorio && campo.current) || caja.current)?.focus({ preventScroll: true });
  }, [escritorio, listo]);

  // Escape cierra, salvo que haya una hoja o una guía encima.
  const cerrar = useRef(onCerrar);
  cerrar.current = onCerrar;
  useEffect(() => {
    const alEscapar = (e: globalThis.KeyboardEvent) => {
      if (e.key !== 'Escape' || document.querySelector('.hoja, .tour')) return;
      const t = e.target as Node;
      if (t === document.body || caja.current?.contains(t)) cerrar.current();
    };
    document.addEventListener('keydown', alEscapar);
    return () => document.removeEventListener('keydown', alEscapar);
  }, []);

  useEffect(() => {
    if (escritorio) return;
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = antes;
    };
  }, [escritorio]);

  // La última pregunta queda arriba, para leer la respuesta desde el principio.
  useEffect(() => {
    const mias = registro.current?.querySelectorAll('.chat__yo');
    const ultima = mias?.[mias.length - 1];
    // Solo se mueve la conversación: scrollIntoView también correría el panel y su encabezado.
    if (registro.current && ultima) {
      registro.current.scrollTop +=
        ultima.getBoundingClientRect().top - registro.current.getBoundingClientRect().top - 12;
    }
    // Si el botón tocado desapareció, el foco no se sale del chat.
    if (document.activeElement === document.body) caja.current?.focus({ preventScroll: true });
  }, [mensajes.length, contenido]);

  function alTeclear(e: KeyboardEvent) {
    // Lo que se teclea en el chat no dispara los atajos de la pantalla (aprobar un pago, el PIN).
    if (e.key !== 'Escape') e.stopPropagation();
    if (e.key !== 'Tab' || escritorio || !caja.current) return;
    const lista = Array.from(caja.current.querySelectorAll<HTMLElement>(ENFOCABLES));
    const primero = lista[0];
    const ultimo = lista[lista.length - 1];
    if (!primero || !ultimo) return;
    const actual = document.activeElement;
    if (e.shiftKey && (actual === primero || actual === caja.current)) {
      e.preventDefault();
      ultimo.focus();
    } else if (!e.shiftKey && actual === ultimo) {
      e.preventDefault();
      primero.focus();
    }
  }

  const poses = mensajes.filter((m) => m.pose);
  const pose: Pose = poses[poses.length - 1]?.pose ?? 'saluda';

  return (
    <>
      {escritorio ? null : <div className="chat__velo" aria-hidden="true" />}
      {/* El ciclo de Tab del diálogo. */}
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={caja}
        className="chat"
        role="dialog"
        aria-modal={!escritorio}
        aria-labelledby={idTitulo}
        tabIndex={-1}
        onKeyDown={alTeclear}
      >
        <header className="chat__cabeza">
          <img src={`/pascalbot/${pose}-cara.webp`} alt="" width={48} height={48} />
          <h2 id={idTitulo}>Pascalbot</h2>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cerrar
          </Boton>
        </header>
        {contenido ? (
          <Conversacion
            {...props}
            contenido={contenido}
            texto={texto}
            setTexto={setTexto}
            registro={registro}
            campo={campo}
          />
        ) : (
          <div className="chat__espera" role="status">
            {error ? (
              <>
                <p>No pudimos cargar la ayuda.</p>
                <Boton variante="secundario" icono="sync" onClick={reintentar}>
                  Reintentar
                </Boton>
                <a href={enlaceContacto()} target="_blank" rel="noopener">
                  Escribir por WhatsApp
                </a>
              </>
            ) : (
              <p>Cargando la ayuda…</p>
            )}
          </div>
        )}
        <span className="solo-lectores">{rol ? '' : 'Ayuda sin haber entrado'}</span>
      </div>
    </>
  );
}

function Conversacion({
  mensajes,
  setMensajes,
  rol,
  ruta,
  onIr,
  onGuia,
  contenido,
  texto,
  setTexto,
  registro,
  campo,
}: PanelBotProps & {
  contenido: Contenido;
  texto: string;
  setTexto(v: string): void;
  registro: React.RefObject<HTMLDivElement | null>;
  campo: React.RefObject<HTMLInputElement | null>;
}) {
  const { articulos, guias } = contenido;
  const entorno = { rol, articulos };
  const visibles = visiblesPara(articulos, rol);
  const porId = new Map(visibles.map((a) => [a.id, a]));
  const escribiendo =
    texto.trim().length >= 3
      ? buscar(texto, entorno)
          .filter((r) => r.puntaje >= 0.3)
          .slice(0, 3)
      : [];

  function agregar(mio: string | null, respuesta: Respuesta) {
    setMensajes((lista) => {
      let id = lista.length;
      const nuevos: Mensaje[] = mio === null ? [] : [{ id: id++, de: 'yo', texto: [mio] }];
      return [...lista, ...nuevos, { ...respuesta, id, de: 'bot' }];
    });
    setTexto('');
  }

  const elegir = (a: Articulo) =>
    agregar(a.pregunta, { pose: 'explica', articulo: a.id, duda: a.pregunta });

  const escritorio = useEscritorio();
  function enviar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    // En el celular se guarda el teclado para leer la respuesta.
    const chat = e.currentTarget.closest<HTMLElement>('[role="dialog"]');
    (escritorio ? campo.current : chat)?.focus({ preventScroll: true });
    const t = texto.trim();
    if (t) agregar(t, responder(t, entorno));
  }

  function opinar(m: Mensaje, sirvio: boolean) {
    setMensajes((lista) => lista.map((x) => (x.id === m.id ? { ...x, util: sirvio } : x)));
    const a = m.articulo ? porId.get(m.articulo) : undefined;
    agregar(
      null,
      sirvio
        ? { pose: 'listo', texto: ['¡Qué bien! Aquí estoy si te sale otra duda.'] }
        : {
            pose: 'piensa',
            texto: ['Vaya. Mira si es alguna de estas, o escríbele al equipo.'],
            opciones: a
              ? buscar(a.pregunta, entorno)
                  .map((r) => r.articulo.id)
                  .filter((id) => id !== a.id)
                  .slice(0, 3)
              : [],
            contacto: true,
            duda: m.duda,
          },
    );
  }

  const guiaDe = (id: string | undefined) =>
    rol && onGuia ? guias.find((g) => g.id === id && g.roles.includes(rol as RolAyuda)) : undefined;
  // Sin haber entrado, las pantallas de la app no se pueden abrir.
  const atajo = (ir: Articulo['ir']) =>
    ir && (rol || ir.ruta.startsWith('/planes')) ? (
      <Boton variante="secundario" icono="arrow" onClick={() => onIr(ir.ruta)}>
        {ir.texto}
      </Boton>
    ) : null;

  const chips = (ids: string[]) => (
    <ul className="chat__chips">
      {ids.map((id) => {
        const a = porId.get(id);
        return a ? (
          <li key={id}>
            <button type="button" className="chat__chip" onClick={() => elegir(a)}>
              {a.pregunta}
            </button>
          </li>
        ) : null;
      })}
    </ul>
  );

  function burbuja(m: Mensaje) {
    const a = m.articulo ? porId.get(m.articulo) : undefined;
    const guia = guiaDe(a?.guia);
    const relacionados = a?.relacionados?.filter((id) => porId.has(id)) ?? [];
    return (
      <div key={m.id} className="chat__bot">
        <img src={`/pascalbot/${m.pose ?? 'explica'}-cara.webp`} alt="" width={36} height={36} />
        <div className="chat__globo">
          {m.texto?.map((p) => (
            <p key={p}>{p}</p>
          ))}
          {a ? (
            <>
              <p className="chat__pregunta">{a.pregunta}</p>
              <CuerpoArticulo articulo={a} />
              {atajo(a.ir)}
              {guia ? (
                <Boton icono="book" onClick={() => onGuia?.(guia.id)}>
                  Muéstrame cómo
                </Boton>
              ) : null}
              {relacionados.length ? chips(relacionados) : null}
              {m.util === undefined ? (
                <div className="chat__util" role="group" aria-label="¿Te sirvió?">
                  <span>¿Te sirvió?</span>
                  <Boton variante="secundario" onClick={() => opinar(m, true)}>
                    Sí
                  </Boton>
                  <Boton variante="secundario" onClick={() => opinar(m, false)}>
                    No
                  </Boton>
                </div>
              ) : null}
            </>
          ) : null}
          {atajo(m.ir)}
          {m.opciones?.length ? chips(m.opciones) : null}
          {m.lista ? chips(visibles.map((x) => x.id)) : null}
          {m.contacto ? (
            <div className="chat__salidas">
              <Boton
                variante="secundario"
                icono="list-check"
                onClick={() =>
                  rol
                    ? onIr('/ayuda')
                    : agregar(null, {
                        pose: 'explica',
                        texto: ['Estas son las preguntas que puedo responder aquí:'],
                        lista: true,
                      })
                }
              >
                Ver todas las preguntas
              </Boton>
              <a
                className="boton boton--secundario"
                href={enlaceContacto(m.duda)}
                target="_blank"
                rel="noopener"
              >
                <Icono id="whatsapp" />
                <span>Escribir por WhatsApp</span>
              </a>
              <a className="chat__correo" href={`mailto:${CORREO}`}>
                {CORREO}
              </a>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <>
      <div ref={registro} className="chat__registro" role="log" aria-live="polite">
        <div className="chat__bot">
          <img src="/pascalbot/saluda-cara.webp" alt="" width={36} height={36} />
          <div className="chat__globo">
            <p>
              ¡Hola! Soy Pascalbot, el asistente de Kuadra. Respondo sobre el uso de la app
              {rol ? `; entraste como ${NOMBRE_ROL[rol]}` : ''}.
            </p>
            {chips(sugeridas(ruta, entorno).map((a) => a.id))}
          </div>
        </div>
        {mensajes.map((m) =>
          m.de === 'yo' ? (
            <p key={m.id} className="chat__yo">
              <span className="solo-lectores">Tú: </span>
              {m.texto?.[0]}
            </p>
          ) : (
            burbuja(m)
          ),
        )}
      </div>
      {escribiendo.length ? (
        <ul className="chat__sugerencias" aria-label="Sugerencias">
          {escribiendo.map((r) => (
            <li key={r.articulo.id}>
              <button type="button" onClick={() => elegir(r.articulo)}>
                {r.articulo.pregunta}
              </button>
            </li>
          ))}
        </ul>
      ) : null}
      <form className="chat__formulario" onSubmit={enviar}>
        <input
          ref={campo}
          className="campo__entrada"
          type="text"
          value={texto}
          onChange={(e) => setTexto(e.target.value)}
          aria-label="Escribe tu duda"
          placeholder="Escribe tu duda"
          autoComplete="off"
          enterKeyHint="send"
          maxLength={200}
        />
        <Boton type="submit" disabled={!texto.trim()}>
          Enviar
        </Boton>
      </form>
    </>
  );
}
