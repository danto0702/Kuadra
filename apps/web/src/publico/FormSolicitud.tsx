import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { Boton, CampoSelect, CampoTexto, Casilla } from '../ui';
import { ErrorRegistro, llamar } from './api';
import type { Plan } from './api';
import { VERSION_POLITICA } from './config';

const RE_CORREO = /^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]{2,}$/;
const RE_TELEFONO = /^[0-9+() -]{6,20}$/;

type Campo = 'persona' | 'empresa' | 'correo' | 'telefono' | 'rutas' | 'autoriza' | 'mayor';

export function FormSolicitud({
  planes,
  plan,
  onPlan,
}: {
  planes: Plan[];
  plan: string;
  onPlan: (codigo: string) => void;
}) {
  const [persona, setPersona] = useState('');
  const [empresa, setEmpresa] = useState('');
  const [correo, setCorreo] = useState('');
  const [telefono, setTelefono] = useState('');
  const [rutas, setRutas] = useState('');
  const [autoriza, setAutoriza] = useState(false);
  const [mayor, setMayor] = useState(false);
  const [sitio, setSitio] = useState('');
  const [errores, setErrores] = useState<Partial<Record<Campo, string>>>({});
  const [fallo, setFallo] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const [enviado, setEnviado] = useState(false);
  const formulario = useRef<HTMLFormElement>(null);
  const confirmacion = useRef<HTMLDivElement>(null);
  const [intentos, setIntentos] = useState(0);

  // Tras un envío con errores, el foco va al primer campo por corregir.
  useEffect(() => {
    if (intentos > 0) {
      formulario.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    }
  }, [intentos]);
  useEffect(() => {
    if (enviado) confirmacion.current?.focus();
  }, [enviado]);

  function validar(): Partial<Record<Campo, string>> {
    const e: Partial<Record<Campo, string>> = {};
    if (!persona.trim()) e.persona = 'Escribe tu nombre.';
    if (!empresa.trim()) e.empresa = 'Escribe el nombre de tu empresa o el tuyo.';
    if (!RE_CORREO.test(correo.trim())) e.correo = 'Escribe un correo válido.';
    if (!RE_TELEFONO.test(telefono.trim())) e.telefono = 'Escribe tu número de WhatsApp.';
    const n = Number(rutas);
    if (rutas.trim() && !(Number.isInteger(n) && n >= 1 && n <= 10000))
      e.rutas = 'Escribe un número entero de rutas.';
    if (!autoriza) e.autoriza = 'Necesitamos tu autorización para responderte.';
    if (!mayor) e.mayor = 'El servicio es solo para mayores de 18 años.';
    return e;
  }

  async function enviar(evento: FormEvent) {
    evento.preventDefault();
    if (enviando) return;
    const e = validar();
    setErrores(e);
    setFallo(null);
    if (Object.keys(e).length > 0) return setIntentos((i) => i + 1);
    setEnviando(true);
    try {
      await llamar({
        accion: 'solicitar',
        persona: persona.trim(),
        empresa: empresa.trim(),
        correo: correo.trim().toLowerCase(),
        telefono: telefono.trim(),
        rutas: rutas.trim() ? Number(rutas) : null,
        plan: plan || null,
        autoriza_datos: true,
        mayor_edad: true,
        politica_version: VERSION_POLITICA,
        sitio,
      });
      setEnviado(true);
    } catch (err) {
      setFallo(
        err instanceof ErrorRegistro && err.estado === 429
          ? 'Ya recibimos varias solicitudes desde aquí hoy. Escríbenos por WhatsApp.'
          : err instanceof ErrorRegistro
            ? err.message
            : 'No pudimos enviar la solicitud.',
      );
    } finally {
      setEnviando(false);
    }
  }

  if (enviado) {
    return (
      <div className="formulario formulario--listo" ref={confirmacion} tabIndex={-1} role="status">
        <h2 id="t-solicitar">Recibimos tu solicitud</h2>
        <p>
          La revisamos y te enviamos al correo <strong>{correo.trim().toLowerCase()}</strong> el
          enlace para activar tu prueba. El enlace sirve 72 horas y una sola vez.
        </p>
        <p>Mientras tanto puedes recorrer la demostración con datos ficticios.</p>
        <a className="boton boton--secundario" href="/?demo=1">
          Ver demostración
        </a>
      </div>
    );
  }

  return (
    <form className="formulario" onSubmit={(e) => void enviar(e)} noValidate ref={formulario}>
      <h2 id="t-solicitar">Pide tu prueba de 14 días</h2>
      <p className="pub-apoyo">Sin tarjeta. Te escribimos con el enlace para crear tu cuenta.</p>
      <CampoTexto
        etiqueta="Tu nombre"
        value={persona}
        onChange={(e) => setPersona(e.target.value)}
        autoComplete="name"
        maxLength={120}
        required
        error={errores.persona}
      />
      <CampoTexto
        etiqueta="Empresa o negocio"
        value={empresa}
        onChange={(e) => setEmpresa(e.target.value)}
        autoComplete="organization"
        maxLength={120}
        required
        error={errores.empresa}
      />
      <CampoTexto
        etiqueta="Correo"
        type="email"
        value={correo}
        onChange={(e) => setCorreo(e.target.value)}
        autoComplete="email"
        autoCapitalize="none"
        spellCheck={false}
        maxLength={254}
        required
        error={errores.correo}
      />
      <CampoTexto
        etiqueta="WhatsApp"
        type="tel"
        value={telefono}
        onChange={(e) => setTelefono(e.target.value)}
        autoComplete="tel"
        maxLength={20}
        required
        error={errores.telefono}
      />
      <CampoTexto
        etiqueta="Rutas que manejas (opcional)"
        inputMode="numeric"
        value={rutas}
        onChange={(e) => setRutas(e.target.value)}
        maxLength={5}
        error={errores.rutas}
      />
      {planes.length > 0 ? (
        <CampoSelect
          etiqueta="Plan que te interesa (opcional)"
          value={plan}
          onChange={(e) => onPlan(e.target.value)}
        >
          <option value="">Todavía no sé</option>
          {planes.map((p) => (
            <option key={p.codigo} value={p.codigo}>
              {p.nombre}
            </option>
          ))}
        </CampoSelect>
      ) : null}
      {/* Trampa para robots: invisible, fuera del tabulador y de los lectores de pantalla. */}
      <div className="trampa" aria-hidden="true">
        <label htmlFor="sitio">No llenes este campo</label>
        <input
          id="sitio"
          name="sitio"
          type="text"
          tabIndex={-1}
          autoComplete="off"
          value={sitio}
          onChange={(e) => setSitio(e.target.value)}
        />
      </div>
      <div>
        <Casilla
          checked={autoriza}
          onChange={(e) => setAutoriza(e.target.checked)}
          aria-invalid={errores.autoriza ? true : undefined}
          aria-describedby={errores.autoriza ? 'e-autoriza' : undefined}
        >
          Autorizo a PascalIA a tratar estos datos para responder mi solicitud, según la{' '}
          <a href="/politica-de-datos/" target="_blank" rel="noopener">
            Política de datos
          </a>
          .
        </Casilla>
        {errores.autoriza ? (
          <p className="campo__error" id="e-autoriza">
            {errores.autoriza}
          </p>
        ) : null}
        <Casilla
          checked={mayor}
          onChange={(e) => setMayor(e.target.checked)}
          aria-invalid={errores.mayor ? true : undefined}
          aria-describedby={errores.mayor ? 'e-mayor' : undefined}
        >
          Soy mayor de 18 años.
        </Casilla>
        {errores.mayor ? (
          <p className="campo__error" id="e-mayor">
            {errores.mayor}
          </p>
        ) : null}
      </div>
      {Object.keys(errores).length > 0 ? (
        <p className="campo__error" role="alert">
          Revisa los campos marcados.
        </p>
      ) : null}
      {fallo ? (
        <p className="campo__error" role="alert">
          {fallo}
        </p>
      ) : null}
      <Boton type="submit" cargando={enviando}>
        Enviar solicitud
      </Boton>
    </form>
  );
}
