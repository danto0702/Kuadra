import { useSyncExternalStore } from 'react';
import { Icono } from './Icono';

function suscribir(cb: () => void) {
  window.addEventListener('online', cb);
  window.addEventListener('offline', cb);
  return () => {
    window.removeEventListener('online', cb);
    window.removeEventListener('offline', cb);
  };
}

export function useEnLinea(): boolean {
  return useSyncExternalStore(
    suscribir,
    () => navigator.onLine,
    () => true,
  );
}

export function IndicadorConexion() {
  const enLinea = useEnLinea();
  return (
    <span role="status" className={`conexion ${enLinea ? 'conexion--si' : 'conexion--no'}`}>
      <Icono id={enLinea ? 'sync' : 'wifi-off'} tamano={18} />
      <span>{enLinea ? 'En línea' : 'Sin conexión'}</span>
    </span>
  );
}
