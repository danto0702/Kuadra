import { useState } from 'react';
import type { FormEvent } from 'react';
import { AvisoError } from '../componentes/SinSenal';
import type { Ajustes } from '../datos/plataforma';
import { Boton, CampoTexto, Tarjeta } from '../ui';
import { Cargando, mensajePanel, useConsulta, usePanel } from './comunes';

export function PanelAjustes() {
  const { datos, error, cargar } = useConsulta<Ajustes>('plataforma_ajustes_ver');
  return (
    <>
      <h1 className="pagina__titulo">Ajustes</h1>
      <Cargando error={error} vacio={!datos} onReintentar={() => void cargar()} />
      {datos ? <Formulario inicial={datos} /> : null}
    </>
  );
}

function Formulario({ inicial }: { inicial: Ajustes }) {
  const { api, enLinea } = usePanel();
  const [v, setV] = useState(inicial);
  const [aviso, setAviso] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  async function guardar(e: FormEvent) {
    e.preventDefault();
    setOcupado(true);
    setAviso(null);
    setError(null);
    try {
      await api.rpc('plataforma_guardar_ajustes', { p: v });
      setAviso('Ajustes guardados.');
    } catch (err) {
      setError(mensajePanel(err));
    }
    setOcupado(false);
  }
  return (
    <Tarjeta className="ficha__bloque">
      <form className="formulario" onSubmit={(e) => void guardar(e)} noValidate>
        <label className="campo">
          <span className="campo__etiqueta">Instrucciones de pago</span>
          <textarea
            className="campo__entrada panel__texto"
            rows={5}
            value={v.instrucciones_pago}
            onChange={(e) => setV({ ...v, instrucciones_pago: e.target.value })}
          />
        </label>
        <CampoTexto
          etiqueta="WhatsApp de contacto"
          inputMode="tel"
          value={v.contacto_whatsapp}
          onChange={(e) => setV({ ...v, contacto_whatsapp: e.target.value })}
        />
        <CampoTexto
          etiqueta="Correo de contacto"
          type="email"
          value={v.contacto_correo}
          onChange={(e) => setV({ ...v, contacto_correo: e.target.value })}
        />
        <AvisoError texto={error} />
        {aviso ? <p role="status">{aviso}</p> : null}
        <Boton type="submit" cargando={ocupado} disabled={!enLinea} className="config__accion">
          Guardar ajustes
        </Boton>
      </form>
    </Tarjeta>
  );
}
