import { useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useApp } from '../../app/contexto';
import { ignorarBloqueo } from '../../seguridad/cifradoLocal';
import { ErrorApi } from '../../datos/api';
import type { Ajustes } from '../../datos/plataforma';
import { ID_TRANSACCION, REFERENCIA_EN_LINEA } from '../../datos/pagosEnLinea';
import type { EstadoEnLinea } from '../../datos/pagosEnLinea';
import { guardarRegreso, intentoDe, leerRegreso, olvidarRegreso } from '../../datos/regresoPago';
import type { Regreso } from '../../datos/regresoPago';
import { CONTACTO, enlaceWhatsApp } from '../../publico/config';
import { Boton, Icono } from '../../ui';

export type Vista = 'comprobando' | 'error' | 'no_encontrado' | EstadoEnLinea;

interface Resultado {
  vista: Vista;
  /** Nombre de la empresa del pago, solo si no es la que está en uso. */
  otraEmpresa: string | null;
}

/** El servidor dijo que ese pago no es de esa empresa (no es un fallo pasajero). */
const noEsDeAqui = (err: unknown) =>
  err instanceof ErrorApi &&
  // P0002 (no encontrado) puede llegar como 500: manda el código.
  (err.codigo === 'P0002' || err.codigo === '42501' || (!err.transitorio && err.estado !== 401));

/**
 * Aviso del regreso desde Wompi (`/plan?pago=…&id=…`). Se guarda en el teléfono hasta que la
 * persona lo cierra: sirve aunque falle la red, se bloquee la app o cambie de empresa.
 */
export function RegresoPago({
  ajustes,
  enLinea,
  onAprobado,
  onVista,
}: {
  ajustes: Ajustes | undefined;
  enLinea: boolean;
  onAprobado(): void;
  onVista(vista: Vista | null): void;
}) {
  const { api, db, contexto, cambiarRuta } = useApp();
  const [parametros, setParametros] = useSearchParams();
  const [regreso, setRegreso] = useState<Regreso | null>(null);
  const [resultado, setResultado] = useState<Resultado | null>(null);
  const [errorCambio, setErrorCambio] = useState<string | null>(null);
  const turno = useRef(0);
  /** Referencia del aviso cerrado: una lectura en vuelo no debe revivirlo. */
  const cerrada = useRef<string | null>(null);
  const orgActual = contexto?.org_id;
  const rol = contexto?.rol;
  const avisar = useRef({ onAprobado, onVista });
  avisar.current = { onAprobado, onVista };

  const referenciaUrl = parametros.get('pago');
  const idUrl = parametros.get('id');

  // Primero se guarda lo que trae la dirección; solo entonces se quita de ella.
  useEffect(() => {
    let vivo = true;
    void (async () => {
      if (referenciaUrl === null) {
        const guardado = await leerRegreso(db);
        if (vivo && guardado && guardado.referencia !== cerrada.current) {
          setRegreso((actual) => actual ?? guardado);
        }
        return;
      }
      const nuevo = REFERENCIA_EN_LINEA.test(referenciaUrl)
        ? { referencia: referenciaUrl, id: idUrl && ID_TRANSACCION.test(idUrl) ? idUrl : null }
        : null;
      if (nuevo) await guardarRegreso(db, nuevo);
      if (!vivo) return;
      if (nuevo) setRegreso(nuevo);
      setParametros({}, { replace: true });
    })().catch(ignorarBloqueo);
    return () => {
      vivo = false;
    };
  }, [db, referenciaUrl, idUrl, setParametros]);

  const comprobar = useCallback(async () => {
    if (!regreso) return;
    const mio = ++turno.current;
    const poner = (vista: Vista, otraEmpresa: string | null = null) => {
      if (mio !== turno.current) return;
      setResultado({ vista, otraEmpresa });
      avisar.current.onVista(vista);
    };
    poner('comprobando');
    try {
      const { referencia, id } = regreso;
      const intento = await intentoDe(db, referencia);
      let candidatas: Array<{ org_id: string; org_nombre: string }>;
      if (intento) candidatas = [intento];
      else {
        // Se inició en otro navegador: se busca entre las empresas que la persona administra.
        const lista = await api.mis_contextos();
        candidatas = lista
          .filter((o) => o.rol === 'admin')
          .sort((a, b) => Number(b.org_id === orgActual) - Number(a.org_id === orgActual));
      }
      for (const { org_id, org_nombre } of candidatas) {
        let estado: EstadoEnLinea | undefined;
        try {
          const r = (await api.rpc('estado_pago_en_linea', {
            p_org_id: org_id,
            p_referencia: referencia,
          })) as { estado?: EstadoEnLinea } | null;
          estado = r?.estado;
        } catch (err) {
          if (noEsDeAqui(err)) continue;
          throw err;
        }
        if (!estado) continue;
        if (id) estado = (await api.pagos.verificar({ org_id, referencia, id })).estado;
        poner(estado, org_id === orgActual && rol === 'admin' ? null : org_nombre);
        if (estado === 'aprobado' && mio === turno.current) avisar.current.onAprobado();
        return;
      }
      poner('no_encontrado');
    } catch {
      poner('error');
    }
  }, [api, db, regreso, orgActual, rol]);

  useEffect(() => {
    void comprobar();
  }, [comprobar, enLinea]);

  function cerrar() {
    turno.current += 1;
    cerrada.current = regreso?.referencia ?? null;
    void olvidarRegreso(db);
    setRegreso(null);
    setResultado(null);
    onVista(null);
  }

  const vista = resultado?.vista;
  const otra = resultado?.otraEmpresa;
  const conContacto = vista === 'por_revisar' || vista === 'no_encontrado' || vista === 'cerrado';
  const correo = ajustes?.contacto_correo || CONTACTO.correo;
  const whatsapp = ajustes?.contacto_whatsapp || CONTACTO.whatsapp;

  // La región viva existe desde antes para que el lector anuncie el resultado.
  return (
    <div aria-live="polite">
      {regreso && vista ? (
        <div className="regreso-pago" data-testid="regreso-pago" data-estado={vista}>
          <p className="banner">
            <Icono
              id={vista === 'aprobado' ? 'check' : vista === 'comprobando' ? 'sync' : 'alert'}
            />
            <span>{TEXTO[vista]}</span>
          </p>
          {otra ? (
            <p>
              Este pago es de <strong>{otra}</strong>.
            </p>
          ) : null}
          <p className="pagina__apoyo regreso-pago__referencia">Referencia {regreso.referencia}</p>
          <div className="ficha__acciones">
            {vista === 'creado' ? (
              <Boton variante="secundario" icono="sync" onClick={() => void comprobar()}>
                Revisar
              </Boton>
            ) : null}
            {vista === 'error' ? (
              <Boton variante="secundario" icono="sync" onClick={() => void comprobar()}>
                Reintentar
              </Boton>
            ) : null}
            {conContacto ? (
              <>
                <a
                  className="boton boton--secundario"
                  href={enlaceWhatsApp(whatsapp, `Pago en línea ${regreso.referencia}`)}
                  target="_blank"
                  rel="noopener"
                >
                  <Icono id="whatsapp" />
                  <span>Escríbenos por WhatsApp</span>
                </a>
                <a className="boton boton--secundario" href={`mailto:${correo}`}>
                  <span>{correo}</span>
                </a>
              </>
            ) : null}
            {otra ? (
              <Boton
                variante="secundario"
                onClick={() => {
                  setErrorCambio(null);
                  void cambiarRuta().catch((err: unknown) =>
                    setErrorCambio(err instanceof Error ? err.message : 'No pudimos cambiar.'),
                  );
                }}
              >
                Cambiar de empresa
              </Boton>
            ) : null}
            {vista !== 'comprobando' ? (
              <Boton variante="fantasma" onClick={cerrar}>
                Cerrar aviso
              </Boton>
            ) : null}
          </div>
          {errorCambio ? <p className="campo__error">{errorCambio}</p> : null}
        </div>
      ) : null}
    </div>
  );
}

const PENDIENTE = 'Wompi aún lo está procesando; se activa solo.';
const TEXTO: Record<Vista, string> = {
  comprobando: 'Comprobando tu pago con Wompi…',
  creado: PENDIENTE,
  aprobado: 'Pago aprobado. El plan quedó al día.',
  rechazado: 'El pago no se aprobó. Puedes intentar de nuevo.',
  por_revisar: 'Recibimos el aviso de tu pago y lo estamos revisando. No pagues otra vez.',
  cerrado: 'Ya revisamos este pago. Mira tu historial de pagos o escríbenos si tienes dudas.',
  no_encontrado:
    'No encontramos este pago en tus empresas. Si te cobraron, escríbenos y no pagues otra vez.',
  error:
    'No pudimos comprobar tu pago. Revisa tu conexión y vuelve a intentarlo. Si ya pagaste, no pagues otra vez.',
};
