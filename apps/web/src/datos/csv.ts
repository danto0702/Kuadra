/** Armado de CSV: un archivo por conjunto; varios van en un .zip. Se carga solo al exportar. */
import { generarCsv } from '@kuadra/dominio';
import { strToU8, zipSync } from 'fflate';
import { DEFINICIONES } from './columnas';
import type { Conjunto, FilaExportada } from './reportes';

export function csvDe(conjunto: Conjunto, filas: readonly FilaExportada[]): string {
  const { columnas } = DEFINICIONES[conjunto];
  return generarCsv(
    columnas.map((c) => c.titulo),
    filas.map((f) => columnas.map((c) => f[c.clave])),
  );
}

export function archivoCsv(
  partes: ReadonlyArray<{ conjunto: Conjunto; filas: FilaExportada[] }>,
  marca: string,
): { blob: Blob; nombre: string } {
  if (partes.length === 1) {
    const [{ conjunto, filas }] = partes as [(typeof partes)[number]];
    return {
      blob: new Blob([csvDe(conjunto, filas)], { type: 'text/csv;charset=utf-8' }),
      nombre: `kuadra-${conjunto}-${marca}.csv`,
    };
  }
  const entradas = Object.fromEntries(
    partes.map((p) => [`${p.conjunto}.csv`, strToU8(csvDe(p.conjunto, p.filas))]),
  );
  return {
    blob: new Blob([zipSync(entradas) as Uint8Array<ArrayBuffer>], { type: 'application/zip' }),
    nombre: `kuadra-csv-${marca}.zip`,
  };
}
