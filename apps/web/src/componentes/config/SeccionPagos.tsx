import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../app/contexto';
import { useSuscripcion } from '../../app/useSuscripcion';
import { mensajeServidor } from '../../datos/errores';
import {
  MAX_LLAVES,
  TIPOS_LLAVE,
  analizarQr,
  ayudaLlave,
  datosPago,
  fusionarPago,
  leerQr,
  mismasLlaves,
  mismoPago,
  mismoQr,
  motivoRechazo,
  titularQr,
  validarLlave,
} from '../../datos/qrPago';
import type { DatosPago } from '../../datos/qrPago';
import { useConfiguracion } from '../../pages/PaginaConfiguracion';
import { Boton, CampoSelect, CampoTexto, Casilla, Hoja, Tarjeta } from '../../ui';
import { PantallaQr } from '../PantallaQr';
import { QrDibujado } from '../QrDibujado';
import { AvisoError } from '../SinSenal';

const CONFLICTO =
  'Otra persona cambió el QR o las llaves mientras tanto. No guardamos nada: aquí está lo que hay ahora. Revísalo y repite tu cambio.';

/** Carga del QR y las llaves de pago que los cobradores muestran al cliente. */
export function SeccionPagos() {
  const { datos, recargar, enLinea } = useConfiguracion();
  const { api, contexto } = useApp();
  const { soloLectura } = useSuscripcion();
  const [inicial, setInicial] = useState(() => datosPago(datos.org.config));
  const [form, setForm] = useState(inicial);
  const [probado, setProbado] = useState(false);
  const [tipo, setTipo] = useState<string>(TIPOS_LLAVE[0]);
  const [valor, setValor] = useState('');
  const [errorQr, setErrorQr] = useState<string | null>(null);
  const [errorLlave, setErrorLlave] = useState<string | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [leyendo, setLeyendo] = useState(false);
  const [confirmando, setConfirmando] = useState(false);
  const [guardando, setGuardando] = useState(false);
  const [viendo, setViendo] = useState(false);
  const archivo = useRef<HTMLInputElement>(null);

  const bloqueado = !enLinea || soloLectura;
  const analisis = form.qr_contenido ? analizarQr(form.qr_contenido) : null;
  const titular = titularQr(analisis);
  const hayQr = Boolean(form.qr_contenido || form.qr_url);
  const pedirPrueba = analisis?.tipo === 'otro' && !mismoQr(inicial, form);

  function poner(cambios: Partial<DatosPago>) {
    setAviso(null);
    setError(null);
    setForm((f) => ({ ...f, ...cambios }));
  }

  function ponerQr(contenido: string | undefined) {
    setErrorQr(null);
    setProbado(false);
    // La imagen de respaldo anterior podría ser de otra cuenta: se va con el QR que se cambia.
    poner({ qr_contenido: contenido, qr_url: undefined });
  }

  async function alElegir(elegido: File | undefined) {
    if (!elegido) return;
    setLeyendo(true);
    setErrorQr(null);
    setAviso(null);
    try {
      const contenido = await leerQr(elegido);
      const motivo = motivoRechazo(contenido);
      if (motivo) setErrorQr(motivo);
      else ponerQr(contenido);
    } catch (err) {
      setErrorQr(err instanceof Error ? err.message : 'No pudimos leer la imagen.');
    } finally {
      setLeyendo(false);
    }
  }

  function agregar(e: FormEvent) {
    e.preventDefault();
    if (bloqueado) return;
    const r = validarLlave(tipo, valor, form.llaves);
    setErrorLlave(r.error);
    if (!r.llave) return;
    poner({ llaves: [...form.llaves, r.llave] });
    setValor('');
  }

  function pedirGuardar() {
    setAviso(null);
    setError(null);
    if (valor.trim()) return setError('Toca «Agregar llave» o borra lo que escribiste.');
    if (mismoPago(inicial, form)) return setAviso('No hay cambios por guardar.');
    if (pedirPrueba && !probado) {
      return setError('Prueba el QR y marca la casilla antes de guardar.');
    }
    // Cambiar a dónde llega la plata pide una segunda mirada.
    const cambiaQr = Boolean(inicial.qr_contenido || inicial.qr_url) && !mismoQr(inicial, form);
    const cambianLlaves = inicial.llaves.length > 0 && !mismasLlaves(inicial, form);
    if (cambiaQr || cambianLlaves) setConfirmando(true);
    else void guardar();
  }

  async function guardar() {
    setConfirmando(false);
    setGuardando(true);
    try {
      // Se vuelve a leer justo antes de guardar para no pisar otra edición.
      const orgId = contexto!.org_id;
      const fresca = (await api.admin.leer(orgId)).org;
      const config = fusionarPago(inicial, form, fresca.config);
      if (config) await api.admin.actualizarOrg(orgId, { nombre: fresca.nombre, config });
      const actual = datosPago(config ?? fresca.config);
      setInicial(actual);
      setForm(actual);
      setProbado(false);
      await recargar();
      if (config) {
        setAviso('Guardado. Los teléfonos del equipo lo reciben cuando sincronicen con señal.');
      } else setError(CONFLICTO);
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos guardar el QR y las llaves.'));
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="pagos">
      <p className="pagina__apoyo">
        Tus cobradores lo muestran al cliente cuando paga digital, también sin señal.
      </p>

      <Tarjeta className="pagos__bloque" data-tour="pagos-qr" aria-labelledby="pagos-qr-titulo">
        <h2 id="pagos-qr-titulo" className="config__nombre">
          QR del negocio
        </h2>
        {form.qr_contenido ? (
          <>
            {titular ? <p className="pagos__titular">{titular}</p> : null}
            {analisis?.tipo === 'emv' && !titular ? (
              <p>Este QR no dice a nombre de quién está. Pruébalo antes de guardarlo.</p>
            ) : null}
            {analisis?.tipo === 'otro' ? (
              <p>
                Este QR no dice a nombre de quién está. Contiene: <span>{form.qr_contenido}</span>
              </p>
            ) : null}
            <p>Revisa que sea tu negocio: la plata llega a esa cuenta.</p>
            <QrDibujado texto={form.qr_contenido} />
          </>
        ) : form.qr_url ? (
          <img className="qr__imagen" src={form.qr_url} alt="Código QR para pagar al negocio" />
        ) : (
          <p>
            Aún no hay QR. Usa una foto o captura del QR fijo del negocio (el de tu banco o
            billetera).
          </p>
        )}
        {pedirPrueba ? (
          <>
            <p className="banner" role="note">
              <span>
                Kuadra no reconoce este tipo de QR. Escanéalo con la app de un banco antes de
                usarlo.
              </span>
            </p>
            <Casilla checked={probado} onChange={(e) => setProbado(e.target.checked)}>
              Ya probé que este QR sirve para pagar
            </Casilla>
          </>
        ) : null}
        <AvisoError texto={errorQr} />
        <input
          ref={archivo}
          type="file"
          accept="image/*"
          className="solo-lectores"
          tabIndex={-1}
          aria-label="Imagen del QR"
          onChange={(e) => {
            const elegido = e.target.files?.[0];
            // Permite volver a elegir el mismo archivo.
            e.target.value = '';
            void alElegir(elegido);
          }}
        />
        <Boton
          variante="secundario"
          icono="doc"
          cargando={leyendo}
          disabled={bloqueado}
          onClick={() => archivo.current?.click()}
        >
          {hayQr ? 'Cambiar imagen' : 'Cargar imagen del QR'}
        </Boton>
        {hayQr ? (
          <Boton variante="fantasma" disabled={bloqueado} onClick={() => ponerQr(undefined)}>
            Quitar QR
          </Boton>
        ) : null}
      </Tarjeta>

      <Tarjeta className="pagos__bloque" data-tour="pagos-llaves" aria-labelledby="pagos-llaves">
        <h2 id="pagos-llaves" className="config__nombre">
          Llaves de pago
        </h2>
        {form.llaves.length === 0 ? <p>Aún no hay llaves.</p> : null}
        <ul className="pagos__llaves">
          {form.llaves.map((l, i) => (
            <li key={`${l.tipo}-${l.valor}`}>
              <span>
                <span className="qr__tipo">{l.tipo}</span>
                <span className="qr__valor">{l.valor}</span>
              </span>
              <Boton
                variante="fantasma"
                aria-label={`Quitar ${l.tipo} ${l.valor}`}
                disabled={bloqueado}
                onClick={() => poner({ llaves: form.llaves.filter((_, j) => j !== i) })}
              >
                Quitar
              </Boton>
            </li>
          ))}
        </ul>
        {form.llaves.length < MAX_LLAVES ? (
          <form className="formulario" onSubmit={agregar} noValidate>
            <CampoSelect
              etiqueta="Tipo de llave"
              value={tipo}
              disabled={bloqueado}
              onChange={(e) => {
                setTipo(e.target.value);
                setErrorLlave(undefined);
              }}
            >
              {TIPOS_LLAVE.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </CampoSelect>
            <CampoTexto
              etiqueta="Número o llave"
              ayuda={ayudaLlave(tipo)}
              error={errorLlave}
              value={valor}
              disabled={bloqueado}
              maxLength={100}
              autoComplete="off"
              onChange={(e) => {
                setValor(e.target.value);
                setErrorLlave(undefined);
                setError(null);
              }}
            />
            <Boton type="submit" variante="secundario" disabled={bloqueado}>
              Agregar llave
            </Boton>
          </form>
        ) : (
          <p>Ya tienes {MAX_LLAVES} llaves: quita una para agregar otra.</p>
        )}
      </Tarjeta>

      <AvisoError texto={error} />
      {aviso ? (
        <p className="banner" role="status">
          <span>{aviso}</span>
        </p>
      ) : null}
      {bloqueado ? (
        <p id="pagos-motivo" className="campo__ayuda">
          {!enLinea
            ? 'Sin señal: para guardar necesitas conexión.'
            : 'Tu plan está en solo lectura: no se puede cambiar el QR ni las llaves.'}
        </p>
      ) : null}
      <Boton
        data-tour="pagos-guardar"
        cargando={guardando}
        disabled={bloqueado || leyendo}
        aria-describedby={bloqueado ? 'pagos-motivo' : undefined}
        onClick={pedirGuardar}
      >
        Guardar QR y llaves
      </Boton>
      <Boton
        variante="secundario"
        disabled={!hayQr && form.llaves.length === 0}
        onClick={() => setViendo(true)}
      >
        Ver como lo ve el cliente
      </Boton>

      {viendo ? <PantallaQr config={{ ...form }} onCerrar={() => setViendo(false)} /> : null}
      {confirmando ? (
        <Hoja titulo="Confirmar el cambio" onCerrar={() => setConfirmando(false)}>
          {hayQr || form.llaves.length > 0 ? (
            <>
              <p>Desde ahora los clientes pagarán a:</p>
              <ul>
                <li>{hayQr ? `QR: ${titular ?? 'el que ves en pantalla'}` : 'Sin QR'}</li>
                {form.llaves.map((l) => (
                  <li key={`${l.tipo}-${l.valor}`}>
                    {l.tipo}: {l.valor}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p>Desde ahora los clientes no verán QR ni llaves al pagar.</p>
          )}
          <div className="hoja__acciones">
            <Boton disabled={!enLinea} onClick={() => void guardar()}>
              Sí, guardar
            </Boton>
            <Boton variante="secundario" onClick={() => setConfirmando(false)}>
              Volver
            </Boton>
          </div>
        </Hoja>
      ) : null}
    </div>
  );
}
