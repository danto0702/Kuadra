import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { ErrorApi } from '../datos/api';
import { fechaCorta } from '../datos/formato';
import type { ApiPlataforma } from '../datos/plataforma';
import { Boton, CampoTexto, Hoja } from '../ui';
import { AvisoError } from '../componentes/SinSenal';

export interface ValorPanel {
  api: ApiPlataforma;
  enLinea: boolean;
}

export const Panel = createContext<ValorPanel | null>(null);
export const usePanel = () => useContext(Panel)!;

const DEL_SERVIDOR = ['22023', '55000', '23505', 'KU403', 'P0002'];

export function mensajePanel(err: unknown): string {
  if (err instanceof ErrorApi) {
    if (err.estado === 0) return 'Sin conexión. El panel necesita internet.';
    if (err.codigo === '42501' || err.estado === 401 || err.estado === 403) {
      return 'No tienes permiso o tu sesión venció. Vuelve a entrar.';
    }
    if (DEL_SERVIDOR.includes(err.codigo ?? '')) return err.message;
    if (err.codigo === 'cuenta_compartida') {
      return 'Esa cuenta también se usa en otros productos: la persona debe cambiar su contraseña desde allí.';
    }
    if (err.codigo === 'no_aplica') return 'Ya no se puede generar ese enlace.';
  }
  return 'No pudimos completar la acción. Vuelve a intentarlo.';
}

/** Lectura de una función de la plataforma, con recarga manual. */
export function useConsulta<T>(nombre: string, args?: Record<string, unknown>) {
  const { api, enLinea } = usePanel();
  const [datos, setDatos] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const clave = JSON.stringify(args ?? {});
  const cargar = useCallback(async () => {
    try {
      setDatos(await api.rpc<T>(nombre, JSON.parse(clave) as Record<string, unknown>));
      setError(null);
    } catch (err) {
      setError(mensajePanel(err));
    }
  }, [api, nombre, clave]);
  useEffect(() => {
    if (enLinea) void cargar();
  }, [cargar, enLinea]);
  return { datos, error, cargar };
}

export function Cargando({
  error,
  vacio,
  onReintentar,
}: {
  error: string | null;
  vacio: boolean;
  onReintentar(): void;
}) {
  if (error) {
    return (
      <div className="panel__fila">
        <AvisoError texto={error} />
        <Boton variante="secundario" icono="sync" onClick={onReintentar}>
          Reintentar
        </Boton>
      </div>
    );
  }
  return vacio ? <p className="pagina__apoyo">Cargando…</p> : null;
}

/** Confirmación de una acción; con `motivo` es obligatorio escribirlo. */
export function HojaAccion({
  titulo,
  children,
  accion,
  motivo = false,
  etiquetaMotivo = 'Motivo',
  peligro = false,
  onConfirmar,
  onCerrar,
}: {
  titulo: string;
  children?: ReactNode;
  accion: string;
  motivo?: boolean;
  etiquetaMotivo?: string;
  peligro?: boolean;
  onConfirmar(motivo: string): Promise<void>;
  onCerrar(): void;
}) {
  const { enLinea } = usePanel();
  const [texto, setTexto] = useState('');
  const [falta, setFalta] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function enviar(e: FormEvent) {
    e.preventDefault();
    if (motivo && !texto.trim()) {
      setFalta(`Escribe ${etiquetaMotivo === 'Motivo' ? 'el motivo' : 'la nota'}.`);
      return;
    }
    setOcupado(true);
    setError(null);
    try {
      await onConfirmar(texto.trim());
      onCerrar();
    } catch (err) {
      setError(mensajePanel(err));
      setOcupado(false);
    }
  }
  return (
    <Hoja titulo={titulo} onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void enviar(e)} noValidate>
        {children}
        {motivo ? (
          <CampoTexto
            etiqueta={etiquetaMotivo}
            autoComplete="off"
            value={texto}
            error={falta}
            onChange={(e) => setTexto(e.target.value)}
          />
        ) : null}
        <AvisoError texto={error} />
        <div className="hoja__acciones">
          <Boton
            type="submit"
            variante={peligro ? 'peligro' : 'primario'}
            cargando={ocupado}
            disabled={!enLinea}
          >
            {accion}
          </Boton>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </Hoja>
  );
}

export const dia = (iso: string | null | undefined) => (iso ? fechaCorta(iso.slice(0, 10)) : '—');
