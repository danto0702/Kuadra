import { useCallback, useEffect, useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../app/contexto';
import { mensajeServidor } from '../../datos/errores';
import { ErrorApi } from '../../datos/api';
import { DURACIONES, fechaHora } from '../../datos/soporte';
import type { Concesion, EstadoSoporte } from '../../datos/soporte';
import { useConfiguracion } from '../../pages/PaginaConfiguracion';
import { Boton, CampoSelect, CampoTexto, Hoja, Tarjeta } from '../../ui';
import { AvisoError } from '../SinSenal';

const mensaje = (err: unknown, porDefecto: string) =>
  err instanceof ErrorApi && ['22023', '55000'].includes(err.codigo ?? '')
    ? `${err.message.replace(/\.$/, '')}.`
    : mensajeServidor(err, porDefecto);

function Ingresos({ lista }: { lista: string[] }) {
  if (lista.length === 0) return <p className="pagina__apoyo">PascalIA no ha ingresado.</p>;
  return (
    <ul className="ficha__lista">
      {lista.map((i, n) => (
        <li key={`${i}-${n}`} className="ficha__fila">
          <span>Ingreso de PascalIA: {fechaHora(i)}</span>
        </li>
      ))}
    </ul>
  );
}

function Anterior({ c }: { c: Concesion }) {
  return (
    <li className="config__item">
      <p className="config__nombre">{c.motivo}</p>
      <p className="pagina__apoyo">
        Autorizado el {fechaHora(c.creada_en)}
        {c.creada_por_nombre ? ` por ${c.creada_por_nombre}` : ''} ·{' '}
        {c.revocada ? 'Lo quitaste' : `Terminó el ${fechaHora(c.hasta)}`}
      </p>
      <Ingresos lista={c.ingresos} />
    </li>
  );
}

export function SeccionSoporte() {
  const { api, contexto } = useApp();
  const { enLinea } = useConfiguracion();
  const orgId = contexto!.org_id;
  const [estado, setEstado] = useState<EstadoSoporte | null>(null);
  const [errorLectura, setErrorLectura] = useState<string | null>(null);
  const [motivo, setMotivo] = useState('');
  const [horas, setHoras] = useState('24');
  const [falta, setFalta] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [quitando, setQuitando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      setEstado(await api.admin.leerSoporte(orgId));
      setErrorLectura(null);
    } catch (err) {
      setErrorLectura(mensaje(err, 'No pudimos consultar el acceso de soporte.'));
    }
  }, [api, orgId]);

  useEffect(() => {
    if (enLinea) void cargar();
  }, [cargar, enLinea]);

  async function autorizar(e: FormEvent) {
    e.preventDefault();
    const texto = motivo.trim();
    if (texto.length < 5 || texto.length > 300) {
      setFalta('Escribe para qué es (entre 5 y 300 letras).');
      return;
    }
    setFalta(undefined);
    setError(null);
    setOcupado(true);
    try {
      await api.admin.autorizarSoporte(orgId, texto, Number(horas));
      setMotivo('');
    } catch (err) {
      setError(mensaje(err, 'No pudimos autorizar el acceso.'));
    }
    await cargar();
    setOcupado(false);
  }

  async function quitar(id: string) {
    setError(null);
    setOcupado(true);
    try {
      await api.admin.quitarSoporte(id);
      setQuitando(false);
    } catch (err) {
      setError(mensaje(err, 'No pudimos quitar el acceso.'));
    }
    await cargar();
    setOcupado(false);
  }

  const vigente = estado?.vigente;
  const anteriores = estado?.historial.filter((c) => c.id !== vigente?.id) ?? [];
  return (
    <>
      <Tarjeta className="ficha__bloque" aria-labelledby="sop-que">
        <h2 id="sop-que" className="mas__subtitulo">
          Acceso de soporte
        </h2>
        <p>PascalIA no ve tus clientes ni tu cartera a menos que lo autorices aquí.</p>
        <p>
          Con el permiso puede ver, sin cambiar nada, rutas, personas, clientes, créditos, pagos,
          cajas e historial. No verá documentos, teléfonos, direcciones ni fotos de tus clientes.
          Cada ingreso queda anotado aquí. El permiso termina solo y puedes quitarlo cuando quieras.
        </p>
        <a className="enlace-plan" href="/politica-de-datos/" target="_blank" rel="noopener">
          Política de tratamiento de datos
        </a>
      </Tarjeta>

      <AvisoError texto={errorLectura} />
      {errorLectura ? (
        <Boton variante="secundario" icono="sync" onClick={() => void cargar()}>
          Reintentar
        </Boton>
      ) : null}
      {!estado && !errorLectura && enLinea ? <p className="pagina__apoyo">Cargando…</p> : null}

      {vigente ? (
        <Tarjeta className="ficha__bloque" aria-labelledby="sop-vigente">
          <h2 id="sop-vigente" className="mas__subtitulo">
            Permiso vigente
          </h2>
          <p role="status">
            <strong>PascalIA puede ver tu información hasta el {fechaHora(vigente.hasta)}</strong>
          </p>
          <p>Motivo: {vigente.motivo}</p>
          <Ingresos lista={vigente.ingresos} />
          <AvisoError texto={quitando ? null : error} />
          <div className="ficha__acciones">
            <Boton variante="peligro" disabled={!enLinea} onClick={() => setQuitando(true)}>
              Quitar acceso
            </Boton>
            <Boton
              variante="secundario"
              icono="sync"
              disabled={!enLinea}
              onClick={() => void cargar()}
            >
              Actualizar
            </Boton>
          </div>
        </Tarjeta>
      ) : estado ? (
        <Tarjeta className="ficha__bloque" aria-labelledby="sop-nuevo">
          <h2 id="sop-nuevo" className="mas__subtitulo">
            Autorizar un acceso
          </h2>
          <form className="formulario" onSubmit={(e) => void autorizar(e)} noValidate>
            <CampoTexto
              etiqueta="¿Para qué necesitas ayuda?"
              autoComplete="off"
              maxLength={300}
              value={motivo}
              error={falta}
              onChange={(e) => setMotivo(e.target.value)}
            />
            <CampoSelect
              etiqueta="Duración"
              value={horas}
              onChange={(e) => setHoras(e.target.value)}
            >
              {DURACIONES.map((d) => (
                <option key={d.horas} value={d.horas}>
                  {d.etiqueta}
                </option>
              ))}
            </CampoSelect>
            <AvisoError texto={error} />
            <Boton type="submit" cargando={ocupado} disabled={!enLinea}>
              Autorizar acceso
            </Boton>
          </form>
        </Tarjeta>
      ) : null}

      {anteriores.length > 0 ? (
        <section aria-labelledby="sop-historial">
          <h2 id="sop-historial" className="mas__subtitulo">
            Permisos anteriores
          </h2>
          <ul className="config__lista">
            {anteriores.map((c) => (
              <Anterior key={c.id} c={c} />
            ))}
          </ul>
        </section>
      ) : null}

      {quitando && vigente ? (
        <Hoja titulo="Quitar el acceso de soporte" onCerrar={() => setQuitando(false)}>
          <p>PascalIA dejará de ver tu información de inmediato.</p>
          <AvisoError texto={error} />
          <div className="hoja__acciones">
            <Boton
              variante="peligro"
              cargando={ocupado}
              disabled={!enLinea}
              onClick={() => void quitar(vigente.id)}
            >
              Sí, quitar acceso
            </Boton>
            <Boton variante="fantasma" onClick={() => setQuitando(false)}>
              Cancelar
            </Boton>
          </div>
        </Hoja>
      ) : null}
    </>
  );
}
