import { useCallback, useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, useLocation, useOutletContext } from 'react-router';
import { useApp } from '../app/contexto';
import { useEnLinea } from '../app/useEnLinea';
import { SECCIONES } from '../componentes/config/secciones';
import { GuiaInicio } from '../componentes/GuiaInicio';
import { AvisoError, SinSenal } from '../componentes/SinSenal';
import type { DatosConfig } from '../datos/admin';
import { mensajeServidor } from '../datos/errores';
import { Boton, Icono } from '../ui';

export interface ContextoConfig {
  datos: DatosConfig;
  /** Vuelve a leer del servidor y pone al día la ruta de este teléfono. */
  recargar(): Promise<void>;
  esAdmin: boolean;
  enLinea: boolean;
}

export const useConfiguracion = () => useOutletContext<ContextoConfig>();

export function PaginaConfiguracion() {
  const { api, contexto, refrescarContexto } = useApp();
  const rol = contexto?.rol;
  const gestion = rol === 'admin' || rol === 'supervisor';
  const enLinea = useEnLinea();
  const [datos, setDatos] = useState<DatosConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { pathname } = useLocation();
  const orgId = contexto?.org_id;

  const cargar = useCallback(async () => {
    if (!orgId || !gestion) return;
    try {
      setDatos(await api.admin.leer(orgId));
      setError(null);
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos cargar la configuración.'));
    }
  }, [api, orgId, gestion]);

  useEffect(() => {
    if (enLinea) void cargar();
  }, [cargar, enLinea]);

  if (!gestion) {
    return (
      <>
        <h1 className="pagina__titulo">Configuración</h1>
        <p className="banner" role="alert">
          <Icono id="lock" />
          <span>Tu rol no puede ver la configuración. Habla con el administrador.</span>
        </p>
        <Link to="/" className="boton boton--secundario">
          Volver a la ruta
        </Link>
      </>
    );
  }

  const secciones = SECCIONES.filter((s) => s.roles.includes(rol));
  const actual = pathname.split('/')[2];
  if (!secciones.some((s) => s.ruta === actual)) {
    return <Navigate to={`/configuracion/${secciones[0]!.ruta}`} replace />;
  }

  const contextoConfig: ContextoConfig | null = datos && {
    datos,
    esAdmin: rol === 'admin',
    enLinea,
    recargar: async () => {
      await cargar();
      await refrescarContexto().catch(() => undefined);
    },
  };

  return (
    <>
      <h1 className="pagina__titulo">Configuración</h1>
      {rol === 'supervisor' ? (
        <p className="pagina__apoyo">
          Aquí consultas las plantillas. Editar clientes y crear créditos se hace desde la ficha del
          cliente.
        </p>
      ) : null}
      {rol === 'admin' ? <GuiaInicio compacta /> : null}
      <nav aria-label="Secciones de configuración" className="config__nav">
        {secciones.map((s) => (
          <NavLink key={s.ruta} to={`/configuracion/${s.ruta}`} className="config__pestana">
            {s.etiqueta}
          </NavLink>
        ))}
        {rol === 'admin' ? (
          <Link to="/plan" className="config__pestana">
            Mi plan
          </Link>
        ) : null}
      </nav>
      {!enLinea ? <SinSenal para="ver y cambiar la configuración" /> : null}
      <AvisoError texto={error} />
      {error ? (
        <Boton variante="secundario" icono="sync" onClick={() => void cargar()}>
          Reintentar
        </Boton>
      ) : null}
      {contextoConfig ? (
        <Outlet context={contextoConfig} />
      ) : enLinea && !error ? (
        <p className="pagina__apoyo">Cargando…</p>
      ) : null}
    </>
  );
}
