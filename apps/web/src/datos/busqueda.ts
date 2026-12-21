import { normalizar, normalizarDocumento } from './normalizar';
import type { Cliente, ClienteLocal } from './tipos';

export function prepararCliente(c: Cliente, local = false): ClienteLocal {
  return {
    ...c,
    nombre_n: normalizar(c.nombre),
    apodo_n: normalizar(c.apodo),
    documento_n: normalizarDocumento(c.documento),
    ...(local ? { local: true } : {}),
  };
}

/** Texto único sobre el que se busca (se calcula una vez por cliente). */
export function textoBusqueda(c: Pick<ClienteLocal, 'nombre_n' | 'apodo_n' | 'documento_n'>) {
  return `${c.apodo_n} ${c.nombre_n} ${c.documento_n}`;
}

/** Cada palabra de la consulta debe aparecer (sin tildes ni mayúsculas) en apodo, nombre o documento. */
export function coincide(texto: string, consulta: string): boolean {
  const q = normalizar(consulta);
  if (!q) return true;
  const docQ = normalizarDocumento(consulta);
  return q.split(' ').every((t) => texto.includes(t)) || (docQ.length >= 3 && texto.includes(docQ));
}

export function buscarClientes<T extends ClienteLocal>(
  clientes: readonly T[],
  consulta: string,
): T[] {
  if (!normalizar(consulta)) return [...clientes];
  return clientes.filter((c) => coincide(textoBusqueda(c), consulta));
}
