import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { uuidv7 } from '@kuadra/dominio';
import { useApp } from '../../app/contexto';
import type { RutaAdmin, UsoRuta } from '../../datos/admin';
import { conMetaDeRuta, minutosVisitaValidos } from '../../datos/empresa';
import { esLimiteDeRutas, mensajeServidor } from '../../datos/errores';
import { useConfiguracion } from '../../pages/PaginaConfiguracion';
import { Boton, CampoSelect, CampoTexto, Casilla, Hoja, Tarjeta } from '../../ui';
import { AvisoError } from '../SinSenal';
import { useSuscripcion } from '../../app/useSuscripcion';

export function SeccionRutas() {
  const { soloLectura } = useSuscripcion();
  const { datos, enLinea } = useConfiguracion();
  const [editando, setEditando] = useState<RutaAdmin | 'nueva' | null>(null);
  const [cambiando, setCambiando] = useState<RutaAdmin | null>(null);
  const nombreDe = (id: string | null) => datos.personas.find((p) => p.perfil_id === id)?.nombre;
  return (
    <>
      <Boton
        icono="route"
        className="config__accion"
        data-tour="config-nueva-ruta"
        disabled={!enLinea || soloLectura}
        onClick={() => setEditando('nueva')}
      >
        Nueva ruta
      </Boton>
      {datos.rutas.length === 0 ? (
        <p className="pagina__apoyo">
          Aún no hay rutas. Una ruta es el grupo de clientes que atiende un cobrador.
        </p>
      ) : null}
      <ul className="config__lista" aria-label="Rutas">
        {datos.rutas.map((r) => {
          const supervisan = datos.supervisores
            .filter((s) => s.ruta_id === r.id)
            .map((s) => nombreDe(s.perfil_id))
            .filter(Boolean);
          return (
            <Tarjeta como="li" key={r.id} className="config__item">
              <div className="config__cabeza">
                <h2 className="config__nombre">{r.nombre}</h2>
                <span className={`config__estado ${r.activa ? '' : 'config__estado--no'}`}>
                  {r.activa ? 'Activa' : 'Desactivada'}
                </span>
              </div>
              <p className="pagina__apoyo">
                Cobrador: {nombreDe(r.cobrador_id) ?? 'sin asignar'}
                {supervisan.length > 0 ? ` · Supervisa: ${supervisan.join(', ')}` : ''}
              </p>
              <div className="ficha__acciones">
                <Boton
                  variante="secundario"
                  disabled={!enLinea || soloLectura}
                  onClick={() => setEditando(r)}
                  aria-label={`Editar ${r.nombre}`}
                >
                  Editar
                </Boton>
                <Boton
                  variante="fantasma"
                  // En solo lectura todavía se puede desactivar (para elegir un plan menor).
                  disabled={!enLinea || (soloLectura && !r.activa)}
                  onClick={() => setCambiando(r)}
                  aria-label={`${r.activa ? 'Desactivar' : 'Activar'} ${r.nombre}`}
                >
                  {r.activa ? 'Desactivar' : 'Activar'}
                </Boton>
              </div>
            </Tarjeta>
          );
        })}
      </ul>
      {editando ? (
        <HojaRuta
          ruta={editando === 'nueva' ? null : editando}
          onCerrar={() => setEditando(null)}
        />
      ) : null}
      {cambiando ? <HojaEstadoRuta ruta={cambiando} onCerrar={() => setCambiando(null)} /> : null}
    </>
  );
}

function HojaRuta({ ruta, onCerrar }: { ruta: RutaAdmin | null; onCerrar(): void }) {
  const { api, contexto } = useApp();
  const { datos, recargar, enLinea } = useConfiguracion();
  const id = useRef(ruta?.id ?? uuidv7());
  const [nombre, setNombre] = useState(ruta?.nombre ?? '');
  const [cobrador, setCobrador] = useState(ruta?.cobrador_id ?? '');
  const antes = datos.supervisores.filter((s) => s.ruta_id === ruta?.id).map((s) => s.perfil_id);
  const [marcados, setMarcados] = useState<string[]>(antes);
  const metaAntes = String(datos.org.config.minutos_por_visita_rutas?.[ruta?.id ?? ''] ?? '');
  const [meta, setMeta] = useState(metaAntes);
  const [errorMeta, setErrorMeta] = useState<string>();
  const [errorNombre, setErrorNombre] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [limite, setLimite] = useState(false);
  const [guardando, setGuardando] = useState(false);

  const cobradores = datos.personas.filter(
    (p) => p.activo && (p.rol === 'cobrador' || p.rol === 'admin'),
  );
  const supervisores = datos.personas.filter((p) => p.activo && p.rol === 'supervisor');

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const limpio = nombre.trim();
    const repetido = datos.rutas.some(
      (r) => r.id !== id.current && r.nombre.toLowerCase() === limpio.toLowerCase(),
    );
    setErrorNombre(
      !limpio
        ? 'Escribe el nombre de la ruta.'
        : repetido
          ? 'Ya hay una ruta con ese nombre.'
          : undefined,
    );
    const metaMala = !minutosVisitaValidos(meta);
    setErrorMeta(metaMala ? 'Escribe de 1 a 240 minutos, o déjalo vacío.' : undefined);
    if (!limpio || repetido || metaMala) return;
    setGuardando(true);
    setError(null);
    try {
      const orgId = contexto!.org_id;
      const cambios = { nombre: limpio, cobrador_id: cobrador || null };
      if (ruta) await api.admin.actualizarRuta(ruta.id, cambios);
      else await api.admin.crearRuta({ id: id.current, org_id: orgId, ...cambios });
      for (const p of marcados.filter((x) => !antes.includes(x))) {
        await api.admin.agregarSupervisor(orgId, id.current, p);
      }
      for (const p of antes.filter((x) => !marcados.includes(x))) {
        await api.admin.quitarSupervisor(id.current, p);
      }
      if (meta !== metaAntes) {
        // Se vuelve a leer justo antes de guardar para no pisar otras claves.
        const fresca = (await api.admin.leer(orgId)).org;
        await api.admin.actualizarOrg(orgId, {
          nombre: fresca.nombre,
          config: conMetaDeRuta(fresca.config, id.current, meta),
        });
      }
      await recargar();
      onCerrar();
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos guardar la ruta.'));
      setLimite(esLimiteDeRutas(err));
      setGuardando(false);
    }
  }

  return (
    <Hoja titulo={ruta ? 'Editar ruta' : 'Nueva ruta'} onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <CampoTexto
          etiqueta="Nombre de la ruta"
          value={nombre}
          error={errorNombre}
          autoComplete="off"
          onChange={(e) => setNombre(e.target.value)}
        />
        <CampoSelect
          etiqueta="Cobrador"
          ayuda={
            ruta
              ? 'Si hay una caja abierta, sigue a nombre de quien la abrió.'
              : 'Sin cobrador no se puede abrir la caja.'
          }
          value={cobrador}
          onChange={(e) => setCobrador(e.target.value)}
        >
          <option value="">Sin asignar</option>
          {cobradores.map((p) => (
            <option key={p.perfil_id} value={p.perfil_id}>
              {p.nombre}
              {p.perfil_id === contexto?.perfil_id ? ' (tú)' : ''}
            </option>
          ))}
        </CampoSelect>
        <CampoTexto
          etiqueta="Minutos por visita en esta ruta (opcional)"
          ayuda={
            datos.org.config.minutos_por_visita
              ? `Vacío usa la meta de la empresa: ${datos.org.config.minutos_por_visita} min.`
              : 'El cobrador ve cuánto tiempo le falta. Vacío usa la meta de la empresa.'
          }
          inputMode="numeric"
          value={meta}
          error={errorMeta}
          autoComplete="off"
          onChange={(e) => setMeta(e.target.value.replace(/\D/g, ''))}
        />
        <fieldset className="config__grupo">
          <legend className="campo__etiqueta">Supervisores</legend>
          {supervisores.length === 0 ? (
            <p className="pagina__apoyo">No hay personas con rol de supervisor.</p>
          ) : null}
          {supervisores.map((p) => (
            <Casilla
              key={p.perfil_id}
              checked={marcados.includes(p.perfil_id)}
              onChange={(e) =>
                setMarcados((m) =>
                  e.target.checked ? [...m, p.perfil_id] : m.filter((x) => x !== p.perfil_id),
                )
              }
            >
              {p.nombre}
            </Casilla>
          ))}
        </fieldset>
        <AvisoError texto={error} conPlan={limite} />
        <div className="hoja__acciones">
          <Boton type="submit" cargando={guardando} disabled={!enLinea}>
            Guardar ruta
          </Boton>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </Hoja>
  );
}

function HojaEstadoRuta({ ruta, onCerrar }: { ruta: RutaAdmin; onCerrar(): void }) {
  const { api } = useApp();
  const { recargar, enLinea } = useConfiguracion();
  const [uso, setUso] = useState<UsoRuta | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [limite, setLimite] = useState(false);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!ruta.activa) return;
    api.admin
      .usoRuta(ruta.id)
      .then(setUso)
      .catch((err: unknown) =>
        setError(mensajeServidor(err, 'No pudimos revisar lo que tiene la ruta.')),
      );
  }, [api, ruta]);

  async function confirmar() {
    setGuardando(true);
    setError(null);
    try {
      await api.admin.actualizarRuta(ruta.id, { activa: !ruta.activa });
      await recargar();
      onCerrar();
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos cambiar la ruta.'));
      setLimite(esLimiteDeRutas(err));
      setGuardando(false);
    }
  }

  const accion = ruta.activa ? 'Desactivar' : 'Activar';
  return (
    <Hoja titulo={`¿${accion} ${ruta.nombre}?`} onCerrar={onCerrar}>
      <p>
        {ruta.activa
          ? 'Deja de aparecer al elegir ruta y no se podrán abrir cajas nuevas. No se borra nada.'
          : 'Vuelve a aparecer al elegir ruta.'}
      </p>
      {uso && uso.creditosActivos > 0 ? (
        <p className="banner" role="alert">
          <span>
            Tiene {uso.creditosActivos}{' '}
            {uso.creditosActivos === 1 ? 'crédito activo' : 'créditos activos'}: no se podrán cobrar
            en la calle mientras esté desactivada.
          </span>
        </p>
      ) : null}
      {uso?.cajaAbierta ? (
        <p className="banner" role="alert">
          <span>Tiene una caja sin cerrar. Ciérrala antes, si puedes.</span>
        </p>
      ) : null}
      <AvisoError texto={error} conPlan={limite} />
      <div className="hoja__acciones">
        <Boton
          variante={ruta.activa ? 'peligro' : 'primario'}
          cargando={guardando}
          disabled={!enLinea || (ruta.activa && !uso)}
          onClick={() => void confirmar()}
        >
          {accion} ruta
        </Boton>
        <Boton variante="secundario" onClick={onCerrar}>
          Cancelar
        </Boton>
      </div>
    </Hoja>
  );
}
