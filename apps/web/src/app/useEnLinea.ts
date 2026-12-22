import { useEffect, useState } from 'react';

export function useEnLinea(): boolean {
  const [enLinea, setEnLinea] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const cambiar = () => setEnLinea(navigator.onLine !== false);
    window.addEventListener('online', cambiar);
    window.addEventListener('offline', cambiar);
    cambiar();
    return () => {
      window.removeEventListener('online', cambiar);
      window.removeEventListener('offline', cambiar);
    };
  }, []);
  return enLinea;
}
