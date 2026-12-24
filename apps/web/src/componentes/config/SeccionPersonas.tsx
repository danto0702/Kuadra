import { useState } from 'react';
import type { FormEvent } from 'react';
import { useApp } from '../../app/contexto';
import type { CambiosMembresia, Persona } from '../../datos/admin';
import { mensajeServidor } from '../../datos/errores';
import { aEntero, pesosTxt } from '../../datos/formato';
import {
  impideCambio,
  nombreRol,
  RE_PIN,
  RE_TELEFONO,
  RE_USUARIO,
  ROLES,
} from '../../datos/personas';
import type { Rol } from '../../datos/tipos';
import { useConfiguracion } from '../../pages/PaginaConfiguracion';
import { Boton, CampoSelect, CampoTexto, Casilla, Hoja, Tarjeta } from '../../ui';
import { AvisoError } from '../SinSenal';
import { useSuscripcion } from '../../app/useSuscripcion';

export function SeccionPersonas() {
  const { soloLectura } = useSuscripcion();
  const { datos, enLinea } = useConfiguracion();
  const { contexto } = useApp();
  const [nueva, setNueva] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [gestionando, setGestionando] = useState<string | null>(null);
  const persona = datos.personas.find((p) => p.perfil_id === gestionando);
  return (
    <>
      <Boton
        icono="user"
        className="config__accion"
        data-tour="config-nueva-persona"
        disabled={!enLinea || soloLectura}
        onClick={() => setNueva(true)}
      >
        Nueva persona
      </Boton>
      <ul className="config__lista" aria-label="Personas">
        {datos.personas.map((p) => (
          <Tarjeta como="li" key={p.perfil_id} className="config__item">
            <div className="config__cabeza">
              <h2 className="config__nombre">{p.nombre}</h2>
              <span className={`config__estado ${p.activo ? '' : 'config__estado--no'}`}>
                {p.activo ? 'Activa' : 'Desactivada'}
              </span>
            </div>
            <p className="pagina__apoyo">
              {nombreRol(p.rol)} · usuario {p.usuario}
              {p.perfil_id === contexto?.perfil_id ? ' · eres tú' : ''}
              {p.tope_gasto_diario !== null ? ` · gasto máx. ${pesosTxt(p.tope_gasto_diario)}` : ''}
              {p.tope_credito !== null ? ` · crédito máx. ${pesosTxt(p.tope_credito)}` : ''}
            </p>
            <Boton
              variante="secundario"
              disabled={!enLinea}
              onClick={() => setGestionando(p.perfil_id)}
              aria-label={`Gestionar a ${p.nombre}`}
            >
              Gestionar
            </Boton>
          </Tarjeta>
        ))}
      </ul>
      {aviso ? (
        <p className="banner" role="status">
          <span>{aviso}</span>
          <Boton variante="secundario" onClick={() => setAviso(null)}>
            Entendido
          </Boton>
        </p>
      ) : null}
      {nueva ? <HojaNuevaPersona onCerrar={() => setNueva(false)} onYaExistia={setAviso} /> : null}
      {persona ? <HojaPersona persona={persona} onCerrar={() => setGestionando(null)} /> : null}
    </>
  );
}

const soloDigitos = (t: string) => t.replace(/\D/g, '');

function HojaNuevaPersona({
  onCerrar,
  onYaExistia,
}: {
  onCerrar(): void;
  onYaExistia(aviso: string): void;
}) {
  const { api, contexto } = useApp();
  const { recargar, enLinea } = useConfiguracion();
  const [nombre, setNombre] = useState('');
  const [usuario, setUsuario] = useState('');
  const [telefono, setTelefono] = useState('');
  const [rol, setRol] = useState<Rol>('cobrador');
  const [pin, setPin] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  async function guardar(e: FormEvent) {
    e.preventDefault();
    const u = usuario.trim().toLowerCase();
    const faltan: Record<string, string> = {};
    if (nombre.trim().length < 2) faltan.nombre = 'Escribe el nombre.';
    if (!RE_USUARIO.test(u)) {
      faltan.usuario = 'De 3 a 32 letras minúsculas, números, punto, guion o guion bajo.';
    }
    if (telefono.trim() && !RE_TELEFONO.test(telefono.trim())) {
      faltan.telefono = 'Revisa el teléfono.';
    }
    if (!RE_PIN.test(pin)) faltan.pin = 'El PIN tiene 6 dígitos.';
    setErrores(faltan);
    if (Object.keys(faltan).length > 0) return;
    setGuardando(true);
    setError(null);
    try {
      const creada = await api.admin.usuarios({
        accion: 'crear',
        org_id: contexto!.org_id,
        usuario: u,
        nombre: nombre.trim(),
        ...(telefono.trim() ? { telefono: telefono.trim() } : {}),
        rol,
        pin,
      });
      setPin('');
      await recargar();
      if (creada.existente) {
        onYaExistia(
          `El usuario ${u} ya tenía cuenta en Kuadra: se agregó a tu empresa con el PIN que ya tenía (el que escribiste no se usó).`,
        );
      }
      onCerrar();
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos crear la persona.'));
      setGuardando(false);
    }
  }

  return (
    <Hoja titulo="Nueva persona" onCerrar={onCerrar}>
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <CampoTexto
          etiqueta="Nombre completo"
          value={nombre}
          error={errores.nombre}
          autoComplete="off"
          onChange={(e) => setNombre(e.target.value)}
        />
        <CampoTexto
          etiqueta="Usuario para entrar"
          ayuda="Si ya existe en Kuadra, se agrega a tu empresa y conserva su nombre y su PIN."
          value={usuario}
          error={errores.usuario}
          autoComplete="off"
          autoCapitalize="none"
          onChange={(e) => setUsuario(e.target.value)}
        />
        <CampoTexto
          etiqueta="Teléfono (opcional)"
          inputMode="tel"
          value={telefono}
          error={errores.telefono}
          autoComplete="off"
          onChange={(e) => setTelefono(e.target.value)}
        />
        <CampoSelect etiqueta="Rol" value={rol} onChange={(e) => setRol(e.target.value as Rol)}>
          {ROLES.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </CampoSelect>
        <CampoTexto
          etiqueta="PIN de 6 dígitos"
          ayuda="Entrégaselo en persona. Kuadra no lo vuelve a mostrar."
          type="password"
          inputMode="numeric"
          maxLength={6}
          autoComplete="new-password"
          value={pin}
          error={errores.pin}
          onChange={(e) => setPin(soloDigitos(e.target.value))}
        />
        <AvisoError texto={error} />
        <div className="hoja__acciones">
          <Boton type="submit" cargando={guardando} disabled={!enLinea}>
            Crear persona
          </Boton>
          <Boton variante="fantasma" onClick={onCerrar}>
            Cancelar
          </Boton>
        </div>
      </form>
    </Hoja>
  );
}

function HojaPersona({ persona: p, onCerrar }: { persona: Persona; onCerrar(): void }) {
  const { api, contexto } = useApp();
  const { datos, recargar, enLinea } = useConfiguracion();
  const yo = contexto!.perfil_id;
  const orgId = contexto!.org_id;
  const soyYo = p.perfil_id === yo;
  // La función de usuarios no deja tocar el PIN ni las sesiones de otro administrador.
  const otroAdmin = p.rol === 'admin' && !soyYo;
  const [rol, setRol] = useState<Rol>(p.rol);
  const [gasto, setGasto] = useState(p.tope_gasto_diario?.toString() ?? '');
  const [credito, setCredito] = useState(p.tope_credito?.toString() ?? '');
  const [pinActual, setPinActual] = useState('');
  const [pin, setPin] = useState('');
  const [cerrarAlDesactivar, setCerrar] = useState(true);
  const [confirmando, setConfirmando] = useState<'activo' | 'sesiones' | null>(null);
  const [errorPin, setErrorPin] = useState<string>();
  const [error, setError] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function hacer(accion: () => Promise<string>) {
    setOcupado(true);
    setError(null);
    setAviso(null);
    try {
      const hecho = await accion();
      await recargar();
      setAviso(hecho);
      setConfirmando(null);
    } catch (err) {
      setError(mensajeServidor(err, 'No pudimos hacer el cambio.'));
    } finally {
      setOcupado(false);
    }
  }

  /** Se revisa con datos recién leídos: otra persona pudo cambiar a los administradores. */
  async function cambiarMembresia(cambios: CambiosMembresia) {
    const { personas } = await api.admin.leer(orgId);
    const actual = personas.find((x) => x.perfil_id === p.perfil_id) ?? p;
    const motivo = impideCambio(actual, cambios, personas, yo);
    if (motivo) throw new Error(motivo);
    await api.admin.actualizarMembresia(orgId, p.perfil_id, cambios);
  }

  function guardar(e: FormEvent) {
    e.preventDefault();
    void hacer(async () => {
      await cambiarMembresia({
        rol,
        tope_gasto_diario: gasto === '' ? null : aEntero(gasto),
        tope_credito: credito === '' ? null : aEntero(credito),
      });
      return 'Cambios guardados.';
    });
  }

  function cambiarPin(e: FormEvent) {
    e.preventDefault();
    if (!RE_PIN.test(pin) || (soyYo && !RE_PIN.test(pinActual))) {
      setErrorPin('El PIN tiene 6 dígitos.');
      return;
    }
    setErrorPin(undefined);
    void hacer(async () => {
      await api.admin.usuarios(
        soyYo
          ? { accion: 'cambiar_pin', pin_actual: pinActual, pin }
          : { accion: 'cambiar_pin', org_id: orgId, perfil_id: p.perfil_id, pin },
      );
      setPin('');
      setPinActual('');
      return soyYo
        ? 'PIN cambiado. Este equipo se sigue desbloqueando con el anterior hasta que cierres sesión en "Más".'
        : 'PIN cambiado.';
    });
  }

  const cerrarSesiones = () =>
    api.admin.usuarios({ accion: 'cerrar_sesiones', org_id: orgId, perfil_id: p.perfil_id });

  const motivoDesactivar = p.activo ? impideCambio(p, { activo: false }, datos.personas, yo) : null;
  const motivoRol =
    p.rol === 'admin' ? impideCambio(p, { rol: 'cobrador' }, datos.personas, yo) : null;

  return (
    <Hoja titulo={p.nombre} onCerrar={onCerrar}>
      {aviso ? (
        <p className="banner" role="status">
          <span>{aviso}</span>
        </p>
      ) : null}
      <form className="formulario" onSubmit={guardar} noValidate>
        <CampoSelect
          etiqueta="Rol"
          ayuda={motivoRol ?? undefined}
          value={rol}
          disabled={motivoRol !== null}
          onChange={(e) => setRol(e.target.value as Rol)}
        >
          {ROLES.map(([v, t]) => (
            <option key={v} value={v}>
              {t}
            </option>
          ))}
        </CampoSelect>
        <CampoTexto
          etiqueta="Tope de gasto diario (opcional)"
          ayuda={
            gasto
              ? `${pesosTxt(aEntero(gasto))}. Lo que pase de ahí pide aprobación.`
              : 'Sin tope propio: se usa el de la empresa.'
          }
          inputMode="numeric"
          autoComplete="off"
          value={gasto}
          onChange={(e) => setGasto(soloDigitos(e.target.value))}
        />
        <CampoTexto
          etiqueta="Tope de crédito (opcional)"
          ayuda={
            credito
              ? `${pesosTxt(aEntero(credito))}. Máximo que puede prestar como cobrador.`
              : 'Sin tope. Solo aplica cuando presta como cobrador.'
          }
          inputMode="numeric"
          autoComplete="off"
          value={credito}
          onChange={(e) => setCredito(soloDigitos(e.target.value))}
        />
        <Boton type="submit" cargando={ocupado} disabled={!enLinea}>
          Guardar cambios
        </Boton>
      </form>
      <AvisoError texto={error} />

      {otroAdmin ? (
        <p className="pagina__apoyo">
          El PIN y las sesiones de otro administrador solo los cambia esa persona.
        </p>
      ) : (
        <form className="formulario config__bloque" onSubmit={cambiarPin} noValidate>
          <h3>Cambiar PIN</h3>
          {soyYo ? (
            <CampoTexto
              etiqueta="Tu PIN actual"
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoComplete="current-password"
              value={pinActual}
              onChange={(e) => setPinActual(soloDigitos(e.target.value))}
            />
          ) : null}
          <CampoTexto
            etiqueta="PIN nuevo de 6 dígitos"
            type="password"
            inputMode="numeric"
            maxLength={6}
            autoComplete="new-password"
            value={pin}
            error={errorPin}
            onChange={(e) => setPin(soloDigitos(e.target.value))}
          />
          <Boton type="submit" variante="secundario" disabled={!enLinea || ocupado}>
            Cambiar PIN
          </Boton>
        </form>
      )}

      <div className="config__bloque hoja__acciones">
        {!otroAdmin && !soyYo ? (
          <Boton
            variante="secundario"
            icono="lock"
            disabled={!enLinea || ocupado}
            onClick={() => setConfirmando('sesiones')}
          >
            Cerrar sesiones (celular perdido)
          </Boton>
        ) : null}
        {motivoDesactivar ? (
          <p className="pagina__apoyo">{motivoDesactivar}</p>
        ) : (
          <Boton
            variante={p.activo ? 'peligro' : 'secundario'}
            disabled={!enLinea || ocupado}
            onClick={() => setConfirmando('activo')}
          >
            {p.activo ? 'Desactivar persona' : 'Activar persona'}
          </Boton>
        )}
      </div>

      {confirmando === 'sesiones' ? (
        <div className="config__confirmar" role="group" aria-label="Confirmar cierre de sesiones">
          <p>
            Se cierran sus sesiones y su celular borra los datos guardados cuando vuelva a tener
            señal.
          </p>
          <Boton
            variante="peligro"
            cargando={ocupado}
            onClick={() =>
              void hacer(async () => {
                await cerrarSesiones();
                return 'Sesiones cerradas.';
              })
            }
          >
            Sí, cerrar sesiones
          </Boton>
          <Boton variante="fantasma" onClick={() => setConfirmando(null)}>
            No cerrar
          </Boton>
        </div>
      ) : null}
      {confirmando === 'activo' ? (
        <div className="config__confirmar" role="group" aria-label="Confirmar cambio de acceso">
          <p>
            {p.activo
              ? 'Ya no podrá entrar a la empresa. Sus registros se conservan.'
              : 'Podrá volver a entrar con su usuario y PIN.'}
          </p>
          {p.activo && !otroAdmin ? (
            <Casilla checked={cerrarAlDesactivar} onChange={(e) => setCerrar(e.target.checked)}>
              Cerrar también sus sesiones abiertas
            </Casilla>
          ) : null}
          <Boton
            variante={p.activo ? 'peligro' : 'primario'}
            cargando={ocupado}
            onClick={() =>
              void hacer(async () => {
                await cambiarMembresia({ activo: !p.activo });
                if (p.activo && !otroAdmin && cerrarAlDesactivar) await cerrarSesiones();
                return p.activo ? 'Persona desactivada.' : 'Persona activada.';
              })
            }
          >
            {p.activo ? 'Sí, desactivar' : 'Sí, activar'}
          </Boton>
          <Boton variante="fantasma" onClick={() => setConfirmando(null)}>
            Cancelar
          </Boton>
        </div>
      ) : null}
    </Hoja>
  );
}
