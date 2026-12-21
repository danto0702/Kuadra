import { useState } from 'react';
import type { FormEvent } from 'react';
import { useNavigate } from 'react-router';
import { useApp } from '../app/contexto';
import { crearCliente } from '../datos/operaciones';
import { obtenerUbicacion } from '../datos/ubicacion';
import { Boton, CampoTexto, Casilla } from '../ui';
import { ENLACES_LEGALES } from './PantallaAcceso';

export function PaginaClienteNuevo() {
  const { entorno } = useApp();
  const navegar = useNavigate();
  const [nombre, setNombre] = useState('');
  const [apodo, setApodo] = useState('');
  const [documento, setDocumento] = useState('');
  const [telefono, setTelefono] = useState('');
  const [direccion, setDireccion] = useState('');
  const [gps, setGps] = useState(false);
  const [consentimiento, setConsentimiento] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setGuardando(true);
    try {
      const ubicacion = gps ? await obtenerUbicacion(3000) : null;
      const c = await crearCliente(entorno, {
        nombre,
        apodo,
        documento,
        telefono,
        direccion,
        ubicacion,
        consentimiento,
      });
      navegar(`/clientes/${c.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pudimos guardar el cliente.');
      setGuardando(false);
    }
  }

  return (
    <>
      <h1 className="pagina__titulo">Nuevo cliente</h1>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <CampoTexto
          etiqueta="Nombre completo"
          value={nombre}
          onChange={(e) => setNombre(e.target.value)}
          autoComplete="off"
        />
        <CampoTexto
          etiqueta="Nombre del negocio o apodo (opcional)"
          value={apodo}
          onChange={(e) => setApodo(e.target.value)}
          autoComplete="off"
        />
        <CampoTexto
          etiqueta="Documento (opcional)"
          value={documento}
          onChange={(e) => setDocumento(e.target.value)}
          inputMode="numeric"
          autoComplete="off"
        />
        <CampoTexto
          etiqueta="Teléfono (opcional)"
          value={telefono}
          onChange={(e) => setTelefono(e.target.value)}
          inputMode="tel"
          autoComplete="off"
        />
        <CampoTexto
          etiqueta="Dirección (opcional)"
          value={direccion}
          onChange={(e) => setDireccion(e.target.value)}
          autoComplete="off"
        />
        <Casilla checked={gps} onChange={(e) => setGps(e.target.checked)}>
          Guardar mi ubicación actual como la del cliente
        </Casilla>
        <Casilla checked={consentimiento} onChange={(e) => setConsentimiento(e.target.checked)}>
          El cliente autorizó el tratamiento de sus datos personales según la{' '}
          <a href={ENLACES_LEGALES.datos} target="_blank" rel="noopener">
            Política de datos
          </a>
          .
        </Casilla>
        {error ? (
          <p className="campo__error" role="alert">
            {error}
          </p>
        ) : null}
        <div className="hoja__acciones">
          <Boton type="submit" cargando={guardando}>
            Guardar cliente
          </Boton>
          <Boton variante="fantasma" onClick={() => navegar(-1)}>
            Cancelar
          </Boton>
        </div>
      </form>
    </>
  );
}
