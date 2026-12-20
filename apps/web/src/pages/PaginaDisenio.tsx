import { pesos } from '@kuadra/dominio';
import {
  Boton,
  CampoTexto,
  CifraPesos,
  Icono,
  IndicadorConexion,
  InsigniaEstado,
  Tarjeta,
} from '../ui';
import type { EstadoCobro, VarianteBoton } from '../ui';

const VARIANTES: VarianteBoton[] = ['primario', 'secundario', 'peligro', 'fantasma'];
const ESTADOS: EstadoCobro[] = ['cobrado', 'por-verificar', 'mora', 'parcial'];
const ICONOS = [
  'money',
  'route',
  'map',
  'people',
  'user',
  'calendar',
  'chart',
  'alert',
  'check',
  'sync',
  'wifi-off',
  'search',
  'qr',
  'camera',
  'whatsapp',
  'home',
  'lock',
  'shield',
  'history',
  'bell',
  'list-check',
  'pin',
  'clock',
  'doc',
  'upload',
  'arrow',
  'dash',
];

/** Catálogo de componentes. Solo existe en desarrollo y no está enlazado. */
export function PaginaDisenio() {
  return (
    <>
      <h1 className="pagina__titulo">Diseño</h1>
      <Tarjeta className="mas__bloque">
        <h2 className="mas__subtitulo">Botones</h2>
        <div className="catalogo">
          {VARIANTES.map((v) => (
            <Boton key={v} variante={v}>
              {v}
            </Boton>
          ))}
          <Boton cargando>Guardando</Boton>
          <Boton disabled>Deshabilitado</Boton>
          <Boton icono="money">Con icono</Boton>
        </div>
      </Tarjeta>
      <Tarjeta className="mas__bloque">
        <h2 className="mas__subtitulo">Insignias de estado</h2>
        <div className="catalogo">
          {ESTADOS.map((e) => (
            <InsigniaEstado key={e} estado={e} />
          ))}
        </div>
      </Tarjeta>
      <Tarjeta className="mas__bloque">
        <h2 className="mas__subtitulo">Campos</h2>
        <div className="catalogo catalogo--columna">
          <CampoTexto etiqueta="Nombre del negocio" placeholder="Ej.: Tienda de ejemplo" />
          <CampoTexto
            etiqueta="Valor recibido"
            ayuda="Solo números, sin puntos."
            inputMode="numeric"
          />
          <CampoTexto
            etiqueta="Referencia"
            defaultValue="12"
            error="Revisa la referencia: parece incompleta."
          />
        </div>
      </Tarjeta>
      <Tarjeta className="mas__bloque">
        <h2 className="mas__subtitulo">Cifras</h2>
        <div className="catalogo">
          <CifraPesos valor={pesos(0)} />
          <CifraPesos valor={pesos(1250000)} />
          <CifraPesos valor={pesos(-15000)} />
        </div>
      </Tarjeta>
      <Tarjeta className="mas__bloque">
        <h2 className="mas__subtitulo">Conexión</h2>
        <IndicadorConexion />
      </Tarjeta>
      <Tarjeta className="mas__bloque">
        <h2 className="mas__subtitulo">Iconos</h2>
        <ul className="iconos">
          {ICONOS.map((i) => (
            <li key={i} className="iconos__item">
              <Icono id={i} tamano={28} />
              <span>{i}</span>
            </li>
          ))}
        </ul>
      </Tarjeta>
    </>
  );
}
