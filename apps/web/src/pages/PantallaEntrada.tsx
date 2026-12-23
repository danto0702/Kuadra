import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApp } from '../app/contexto';
import { guardarPerfil, leerPerfil, olvidarPerfil } from '../app/perfiles';
import type { PerfilElegible } from '../app/perfiles';
import { PantallaAcceso } from './PantallaAcceso';
import { PantallaBienvenida } from './PantallaBienvenida';
import { PantallaDemo } from './PantallaDemo';

/** Sin sesión local: primero el selector de perfil; después, la entrada de ese perfil. */
export function PantallaEntrada() {
  const { demo, cambiarPerfilDemo } = useApp();
  const { search } = useLocation();
  const navegar = useNavigate();
  // `?correo=1` (quien activa o cambia su contraseña) equivale a elegir dueño.
  const porCorreo = new URLSearchParams(search).get('correo') === '1';
  const [perfil, setPerfil] = useState<PerfilElegible | null>(() => {
    if (demo) return null;
    if (!porCorreo) return leerPerfil();
    guardarPerfil('admin');
    return 'admin';
  });

  // Al cambiar de pantalla, el foco va al contenido nuevo.
  const anterior = useRef(perfil);
  useEffect(() => {
    if (anterior.current === perfil) return;
    anterior.current = perfil;
    document.getElementById('contenido')?.focus();
    document.documentElement.scrollTop = 0;
  }, [perfil]);

  if (cambiarPerfilDemo) return <PantallaDemo />;
  if (demo) return <PantallaAcceso />;
  if (!perfil) {
    return (
      <PantallaBienvenida
        onElegir={(p) => {
          guardarPerfil(p);
          setPerfil(p);
        }}
      />
    );
  }
  return (
    <PantallaAcceso
      key={perfil}
      perfil={perfil}
      onCambiarPerfil={() => {
        olvidarPerfil();
        setPerfil(null);
        if (porCorreo) void navegar('/', { replace: true });
      }}
    />
  );
}
