/** Excel con una hoja por conjunto. Se carga solo al exportar y no va en el precache. */
import { fechaEnZona } from '@kuadra/dominio';
import writeXlsxFile from 'write-excel-file/universal-single-thread';
import type { Cell, Sheet } from 'write-excel-file/universal-single-thread';
import { DEFINICIONES } from './columnas';
import type { Columna } from './columnas';
import type { Conjunto, FilaExportada } from './reportes';

export function celda(columna: Columna, valor: unknown, zona: string): Cell {
  if (valor === null || valor === undefined || valor === '') return null;
  if (columna.tipo === 'fecha') {
    const texto = String(valor);
    // Un instante (con hora) se convierte al día de la organización.
    const dia = texto.includes('T') ? fechaEnZona(Date.parse(texto), zona) : texto;
    if (/^\d{4}-\d{2}-\d{2}$/.test(dia)) {
      return { type: Date, value: new Date(`${dia}T00:00:00Z`), format: 'dd/mm/yyyy' };
    }
  } else if (columna.tipo !== 'texto' && typeof valor === 'number') {
    if (columna.tipo === 'numero') return { type: Number, value: valor };
    return { type: Number, value: valor, format: columna.tipo === 'pesos' ? '#,##0' : '0' };
  }
  // Texto como texto: nunca se interpreta como fórmula.
  return { type: String, value: String(valor) };
}

export async function archivoExcel(
  partes: ReadonlyArray<{ conjunto: Conjunto; filas: FilaExportada[] }>,
  zona: string,
  marca: string,
): Promise<{ blob: Blob; nombre: string }> {
  const hojas = partes.map(({ conjunto, filas }) => {
    const { nombre, columnas } = DEFINICIONES[conjunto];
    return {
      sheet: nombre,
      stickyRowsCount: 1,
      columns: columnas.map((c) => ({ width: c.tipo === 'texto' ? 22 : 16 })),
      data: [
        columnas.map((c): Cell => ({ type: String, value: c.titulo, fontWeight: 'bold' })),
        ...filas.map((f) => columnas.map((c) => celda(c, f[c.clave], zona))),
      ],
    };
  });
  const blob = await writeXlsxFile(hojas as Sheet<Blob>[]).toBlob();
  return { blob, nombre: `kuadra-${marca}.xlsx` };
}
