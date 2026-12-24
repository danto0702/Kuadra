import { useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { uuidv7 } from '@kuadra/dominio';
import { useApp } from '../../app/contexto';
import type { PlantillaAdmin } from '../../datos/admin';
import { mensajeServidor } from '../../datos/errores';
import { aEntero, pesosTxt } from '../../datos/formato';
import {
  condicionesDe,
  condicionesDePlantilla,
  formDe,
  FORM_INICIAL,
  planDe,
  resumenCondiciones,
} from '../../datos/plantillas';
import type { ErroresCondiciones } from '../../datos/plantillas';
import { hoyISO } from '../../datos/reloj';
import { useConfiguracion } from '../../pages/PaginaConfiguracion';
import { Boton, CampoTexto, Hoja, Tarjeta } from '../../ui';
import { CamposCondiciones } from '../CamposCondiciones';
import { PlanVista } from '../PlanVista';
import { AvisoError } from '../SinSenal';
import { useSuscripcion } from '../../app/useSuscripcion';

export function SeccionPlantillas() {
  const { soloLectura } = useSuscripcion();
  const { datos, esAdmin, enLinea, recargar } = useConfiguracion();
  const { api } = useApp();
  const [editando, setEditando] = useState<PlantillaAdmin | 'nueva' | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function alternar(p: PlantillaAdmin) {
    setError(null);
    try {
      await api.admin.actualizarPlantilla(p.id, { activa: !p.activa });
      await recargar();
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos cambiar la plantilla.'));
    }
  }

  return (
    <>
      {esAdmin ? (
        <Boton
          icono="doc"
          className="config__accion"
          data-tour="config-nueva-plantilla"
          disabled={!enLinea || soloLectura}
          onClick={() => setEditando('nueva')}
        >
          Nueva plantilla
        </Boton>
      ) : null}
      {datos.plantillas.length === 0 ? (
        <p className="pagina__apoyo">
          Aún no hay plantillas. Sirven para crear créditos sin escribir las condiciones cada vez.
        </p>
      ) : null}
      <AvisoError texto={error} />
      <ul className="config__lista" aria-label="Plantillas">
        {datos.plantillas.map((p) => (
          <Tarjeta como="li" key={p.id} className="config__item">
            <div className="config__cabeza">
              <h2 className="config__nombre">{p.nombre}</h2>
              <span className={`config__estado ${p.activa ? '' : 'config__estado--no'}`}>
                {p.activa ? 'Activa' : 'Desactivada'}
              </span>
            </div>
            <p className="pagina__apoyo">{resumenCondiciones(condicionesDePlantilla(p))}</p>
            {esAdmin ? (
              <div className="ficha__acciones">
                <Boton
                  variante="secundario"
                  disabled={!enLinea || soloLectura}
                  onClick={() => setEditando(p)}
                  aria-label={`Editar ${p.nombre}`}
                >
                  Editar
                </Boton>
                <Boton
                  variante="fantasma"
                  disabled={!enLinea || soloLectura}
                  onClick={() => void alternar(p)}
                  aria-label={`${p.activa ? 'Desactivar' : 'Activar'} ${p.nombre}`}
                >
                  {p.activa ? 'Desactivar' : 'Activar'}
                </Boton>
              </div>
            ) : null}
          </Tarjeta>
        ))}
      </ul>
      {editando ? (
        <HojaPlantilla
          plantilla={editando === 'nueva' ? null : editando}
          onCerrar={() => setEditando(null)}
        />
      ) : null}
    </>
  );
}

function HojaPlantilla({
  plantilla,
  onCerrar,
}: {
  plantilla: PlantillaAdmin | null;
  onCerrar(): void;
}) {
  const { api, contexto } = useApp();
  const { recargar, enLinea } = useConfiguracion();
  const id = useRef(plantilla?.id ?? uuidv7());
  const [nombre, setNombre] = useState(plantilla?.nombre ?? '');
  const [form, setForm] = useState(
    plantilla ? formDe(condicionesDePlantilla(plantilla)) : FORM_INICIAL,
  );
  const [ejemplo, setEjemplo] = useState('100000');
  const [errores, setErrores] = useState<ErroresCondiciones>({});
  const [errorNombre, setErrorNombre] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const { condiciones } = condicionesDe(form);
  const vista = condiciones ? planDe(condiciones, aEntero(ejemplo), hoyISO(Date.now())) : null;

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const r = condicionesDe(form);
    setErrores(r.errores);
    setErrorNombre(nombre.trim() ? undefined : 'Ponle un nombre.');
    if (!r.condiciones || !nombre.trim()) return;
    setGuardando(true);
    setError(null);
    const campos = {
      nombre: nombre.trim(),
      ...r.condiciones,
      cada_k_dias: r.condiciones.cada_k_dias ?? null,
      mora_tasa_bp: r.condiciones.mora_tasa_bp ?? null,
    };
    try {
      if (plantilla) await api.admin.actualizarPlantilla(plantilla.id, campos);
      else {
        await api.admin.crearPlantilla({
          id: id.current,
          org_id: contexto!.org_id,
          activa: true,
          ...campos,
        });
      }
      await recargar();
      onCerrar();
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos guardar la plantilla.'));
      setGuardando(false);
    }
  }

  return (
    <Hoja titulo={plantilla ? 'Editar plantilla' : 'Nueva plantilla'} onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <CampoTexto
          etiqueta="Nombre de la plantilla"
          value={nombre}
          error={errorNombre}
          autoComplete="off"
          onChange={(e) => setNombre(e.target.value)}
        />
        <CamposCondiciones form={form} errores={errores} onCambio={setForm} />
        <CampoTexto
          etiqueta="Valor de ejemplo para la vista previa"
          ayuda={ejemplo ? pesosTxt(aEntero(ejemplo)) : undefined}
          inputMode="numeric"
          autoComplete="off"
          value={ejemplo}
          onChange={(e) => setEjemplo(e.target.value.replace(/\D/g, ''))}
        />
        {vista?.plan ? (
          <PlanVista plan={vista.plan} titulo="Vista previa si prestas hoy" />
        ) : (
          <p className="pagina__apoyo">
            {vista?.error ?? 'Completa cuotas y tasa para ver la vista previa.'}
          </p>
        )}
        <AvisoError texto={error} />
        <div className="hoja__acciones">
          <Boton type="submit" cargando={guardando} disabled={!enLinea}>
            Guardar plantilla
          </Boton>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </Hoja>
  );
}
