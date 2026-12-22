/** Columnas de cada conjunto exportado, en el orden del contrato (docs/REPORTES.md). */
import type { Conjunto } from './reportes';

export type TipoColumna = 'texto' | 'pesos' | 'entero' | 'numero' | 'fecha';

export interface Columna {
  clave: string;
  titulo: string;
  tipo: TipoColumna;
}

const t = (clave: string, titulo: string): Columna => ({ clave, titulo, tipo: 'texto' });
const p = (clave: string, titulo: string): Columna => ({ clave, titulo, tipo: 'pesos' });
const n = (clave: string, titulo: string): Columna => ({ clave, titulo, tipo: 'entero' });
const d = (clave: string, titulo: string): Columna => ({ clave, titulo, tipo: 'numero' });
const f = (clave: string, titulo: string): Columna => ({ clave, titulo, tipo: 'fecha' });

export const DEFINICIONES: Record<
  Conjunto,
  { nombre: string; porFecha: boolean; columnas: Columna[] }
> = {
  cartera: {
    nombre: 'Cartera',
    porFecha: false,
    columnas: [
      t('credito_id', 'Crédito'),
      t('ruta', 'Ruta'),
      t('cobrador', 'Cobrador'),
      t('cliente', 'Cliente'),
      t('negocio', 'Negocio'),
      t('documento', 'Documento'),
      t('telefono', 'Teléfono'),
      t('direccion', 'Dirección'),
      f('fecha_inicio', 'Fecha de inicio'),
      t('frecuencia', 'Frecuencia'),
      t('estado', 'Estado'),
      p('capital', 'Capital'),
      p('interes_total', 'Interés total'),
      p('total', 'Total'),
      n('num_cuotas', 'Número de cuotas'),
      n('cuotas_pagadas', 'Cuotas pagadas'),
      p('pagado', 'Pagado'),
      p('saldo', 'Saldo'),
      p('saldo_capital', 'Saldo de capital'),
      n('dias_mora', 'Días de mora'),
      f('proxima_cuota', 'Próxima cuota'),
      p('proxima_cuota_saldo', 'Saldo de la próxima cuota'),
    ],
  },
  cuotas: {
    nombre: 'Cuotas',
    porFecha: false,
    columnas: [
      t('credito_id', 'Crédito'),
      t('cliente', 'Cliente'),
      t('ruta', 'Ruta'),
      n('numero', 'Cuota'),
      f('vencimiento', 'Vence'),
      p('valor', 'Valor'),
      p('pagado', 'Pagado'),
      p('saldo', 'Saldo'),
      t('estado_credito', 'Estado del crédito'),
    ],
  },
  clientes: {
    nombre: 'Clientes',
    porFecha: false,
    columnas: [
      t('cliente_id', 'Código del cliente'),
      t('ruta', 'Ruta'),
      t('nombre', 'Nombre'),
      t('negocio', 'Negocio'),
      t('documento', 'Documento'),
      t('telefono', 'Teléfono'),
      t('direccion', 'Dirección'),
      d('lat', 'Latitud'),
      d('lng', 'Longitud'),
      f('creado_en', 'Creado el'),
    ],
  },
  pagos: {
    nombre: 'Pagos',
    porFecha: true,
    columnas: [
      t('pago_id', 'Pago'),
      f('fecha', 'Fecha'),
      t('hora', 'Hora'),
      t('ruta', 'Ruta'),
      t('cobrador', 'Cobrador'),
      t('cliente', 'Cliente'),
      t('credito_id', 'Crédito'),
      t('metodo', 'Método'),
      t('cuenta_destino', 'Cuenta destino'),
      t('banco', 'Banco'),
      t('referencia', 'Referencia'),
      p('monto', 'Monto'),
      t('verificacion', 'Verificación'),
      t('estado', 'Estado'),
      t('motivo', 'Motivo'),
      t('origen', 'Origen'),
    ],
  },
  gastos: {
    nombre: 'Gastos',
    porFecha: true,
    columnas: [
      t('gasto_id', 'Gasto'),
      f('fecha', 'Fecha'),
      t('ruta', 'Ruta'),
      t('cobrador', 'Cobrador'),
      t('categoria', 'Categoría'),
      p('monto', 'Monto'),
      t('nota', 'Nota'),
      t('estado', 'Estado'),
    ],
  },
  cierres: {
    nombre: 'Cierres de caja',
    porFecha: true,
    columnas: [
      t('sesion_id', 'Jornada'),
      f('fecha', 'Fecha'),
      t('ruta', 'Ruta'),
      t('cobrador', 'Cobrador'),
      t('estado', 'Estado'),
      p('base_inicial', 'Base inicial'),
      p('inyecciones', 'Inyecciones'),
      p('efectivo', 'Efectivo cobrado'),
      p('digital_cobrador', 'Digital a cuenta del cobrador'),
      p('desembolsos', 'Desembolsos'),
      p('gastos', 'Gastos'),
      p('entregas', 'Entregas'),
      p('esperado', 'Esperado'),
      p('contado', 'Contado'),
      p('diferencia', 'Diferencia'),
      t('resolucion', 'Resolución'),
      t('nota', 'Nota'),
    ],
  },
  movimientos_caja: {
    nombre: 'Movimientos de caja',
    porFecha: true,
    columnas: [
      t('movimiento_id', 'Movimiento'),
      f('fecha', 'Fecha'),
      t('ruta', 'Ruta'),
      t('cobrador', 'Cobrador'),
      t('tipo', 'Tipo'),
      p('monto', 'Monto'),
      t('estado', 'Estado'),
      t('nota', 'Nota'),
    ],
  },
};
