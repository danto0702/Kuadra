/** Une Pascalbot, las guías paso a paso y lo que la app sabe de quien la usa. */
import { useCallback, useContext, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useApp } from '../app/contexto';
import { useEscritorio } from '../app/useEscritorio';
import { Tutorial } from '../componentes/tutorial/Tutorial';
import { Ayuda, FuenteAyuda } from './contexto';
import type { Mensaje } from './conversacion';
import { Pascalbot } from './Pascalbot';
import type { Guia, RolAyuda } from './tipos';
import { guiasVistas, marcarGuiaVista } from './vistas';

export function ProveedorAyuda({ children }: { children: ReactNode }) {
  const { fase, contexto, demo } = useApp();
  const cargar = useContext(FuenteAyuda);
  const { pathname } = useLocation();
  const navegar = useNavigate();
  const escritorio = useEscritorio();
  const [abierto, setAbierto] = useState(false);
  const [mensajes, setMensajes] = useState<Mensaje[]>([]);
  const [guia, setGuia] = useState<Guia | null>(null);
  const [terminadas, setTerminadas] = useState(0);

  // Con la app bloqueada o sin sesión, el rol no cuenta: solo lo público.
  const rol = fase === 'lista' ? (contexto?.rol ?? null) : null;
  const perfil = contexto?.perfil_id;

  // La conversación dura mientras la app siga abierta; se borra al bloquear, salir o cambiar de rol.
  const rolAnterior = useRef(rol);
  useLayoutEffect(() => {
    const cambio = rol !== rolAnterior.current && fase !== 'elegir';
    if (cambio) rolAnterior.current = rol;
    if (!cambio && fase !== 'bloqueada' && fase !== 'iniciando') return;
    setAbierto(false);
    setMensajes([]);
    setGuia(null);
  }, [fase, rol]);

  const iniciarGuia = useCallback(
    (id: string) => {
      if (!rol) return;
      void cargar().then(({ guias }) => {
        const g = guias.find((x) => x.id === id && x.roles.includes(rol as RolAyuda));
        if (!g) return;
        setAbierto(false);
        setGuia(g);
      });
    },
    [cargar, rol],
  );

  const vistas = useMemo(
    () => (perfil && rol ? guiasVistas(perfil, rol, demo) : new Set<string>()),
    // `terminadas` obliga a releer al acabar una guía.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [perfil, rol, demo, terminadas],
  );
  const valor = useMemo(
    () => ({ abrirBot: () => setAbierto(true), iniciarGuia, vistas }),
    [iniciarGuia, vistas],
  );

  return (
    <Ayuda.Provider value={valor}>
      {children}
      {fase === 'iniciando' ? null : (
        <Pascalbot
          abierto={abierto}
          onAbrir={() => setAbierto(true)}
          onCerrar={() => setAbierto(false)}
          mensajes={mensajes}
          setMensajes={setMensajes}
          rol={rol}
          ruta={pathname}
          onIr={(ruta) => {
            setAbierto(false);
            if (ruta.startsWith('/planes')) window.location.assign(ruta);
            else void navegar(ruta);
          }}
          onGuia={iniciarGuia}
        />
      )}
      {guia && fase === 'lista' ? (
        <Tutorial
          key={guia.id}
          pasos={guia.pasos.map((p, i) => ({ ...p, id: `${guia.id}-${i}` }))}
          escritorio={escritorio}
          textoSaltar="Salir de la guía"
          textoFinal="Listo"
          irA={(ruta) => void navegar(ruta)}
          onTerminar={() => {
            if (perfil && rol) marcarGuiaVista(perfil, rol, guia.id, demo);
            setTerminadas((n) => n + 1);
            setGuia(null);
          }}
          onCerrar={() => setGuia(null)}
        />
      ) : null}
    </Ayuda.Provider>
  );
}
